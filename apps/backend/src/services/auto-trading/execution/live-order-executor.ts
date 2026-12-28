import type { TradingSetup } from '@marketmind/types';
import type { autoTradingConfig} from '../../../db/schema';
import { type Wallet } from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { autoTradingService } from '../../auto-trading';
import { getFuturesClient } from '../../../exchange';
import { feeInQuoteAsset } from '../../commission-in-quote-asset';
import { isAutoTradingEnabled, isWalletActive } from '../../database/walletQueries';
import { openTradesAddUpToPosition, sendAutomaticEntry } from '../../trading/automatic-entry-record';
import { takeTurn } from '../../write-op-mutex';
import { protectionOrderHandler } from './protection-order-handler';
import type { ActiveWatcher } from '../types';
import { log } from '../utils';

export interface LiveOrderResult {
  entryOrderId: string | null;
  actualEntryPrice: number;
  actualQuantity: number;
  actualEntryFee: number | null;
  stopLossOrderId: string | null;
  takeProfitOrderId: string | null;
  stopLossAlgoId: string | null;
  takeProfitAlgoId: string | null;
  stopLossIsAlgo: boolean;
  takeProfitIsAlgo: boolean;
  orderListId: string | null;
}

interface EntryFill {
  entryPrice: number | null;
  entryFee: number | null;
}

const readEntryFill = async ({ wallet, symbol, entryOrderId }: {
  wallet: Wallet;
  symbol: string;
  entryOrderId: string;
}): Promise<EntryFill | null> => {
  try {
    const fill = await getFuturesClient(wallet).getOrderEntryFee(symbol, entryOrderId);
    if (!fill) return null;

    log('> Entry fee captured from Binance', { entryOrderId, entryFee: fill.entryFee, commissionAsset: fill.commissionAsset, avgPrice: fill.avgPrice });
    return {
      entryPrice: fill.avgPrice > 0 ? fill.avgPrice : null,
      entryFee: feeInQuoteAsset(symbol, { amount: fill.entryFee, asset: fill.commissionAsset }) || null,
    };
  } catch (feeError) {
    log('! Failed to fetch entry fee, will be captured on close', { entryOrderId, error: serializeError(feeError) });
    return null;
  }
};

export const executeLiveOrder = async (
  watcher: ActiveWatcher,
  setup: TradingSetup,
  effectiveTakeProfit: number | undefined,
  wallet: Wallet,
  config: typeof autoTradingConfig.$inferSelect,
  dynamicSize: { quantity: number; sizePercent: number; reason?: string; isAdd?: boolean },
  executionId: string,
  setupId: string,
  orderType: 'MARKET',
  useLimit: boolean,
): Promise<LiveOrderResult | null> => {
  const turn = takeTurn();
  let entryOrderId: string;
  let actualEntryPrice: number;
  let actualQuantity: number;
  let actualEntryFee: number | null;
  let stopLossOrderId: string | null = null;
  let takeProfitOrderId: string | null = null;
  let stopLossAlgoId: string | null = null;
  let takeProfitAlgoId: string | null = null;
  let stopLossIsAlgo = false;
  let takeProfitIsAlgo = false;
  let orderListId: string | null = null;

  if (watcher.marketType === 'FUTURES') {
    try {
      const position = await getFuturesClient(wallet).getPosition(watcher.symbol);
      if (!(await openTradesAddUpToPosition({ walletId: watcher.walletId, symbol: watcher.symbol, position }))) return null;
    } catch (positionError) {
      log('✗ Failed to read the position on the exchange, aborting entry', { symbol: watcher.symbol, error: serializeError(positionError) });
      return null;
    }

    try {
      // Respect the user's manually-configured leverage for this symbol
      // when the auto-trading config doesn't specify one. Previously the
      // `?? 1` fallback forced leverage=1 on every entry, silently
      // resetting whatever the user had set in the leverage popover. We
      // now only override when config.leverage is explicitly set —
      // null / undefined means "use whatever Binance has for this
      // symbol".
      if (config.leverage != null) {
        await autoTradingService.setFuturesLeverage(
          wallet,
          watcher.symbol,
          config.leverage
        );
      }

      await autoTradingService.setFuturesMarginType(
        wallet,
        watcher.symbol,
        'CROSSED'
      );

      log('> Futures leverage/margin configured', {
        symbol: watcher.symbol,
        leverage: config.leverage ?? '(user-configured)',
        marginType: 'CROSSED',
      });
    } catch (leverageError) {
      const errorMsg = serializeError(leverageError);
      const isBenignError = errorMsg.includes('No need to change') ||
        errorMsg.includes('leverage not changed') ||
        errorMsg.includes('already set');

      if (isBenignError) {
        log('> Futures leverage/margin already configured (skipping)', {
          symbol: watcher.symbol,
          message: errorMsg,
        });
      } else {
        log('✗ Failed to configure leverage/margin, aborting entry', {
          error: errorMsg,
        });
        return null;
      }
    }
  }

  log(`> LIVE EXECUTION - Placing ${orderType} order on Binance`, {
    walletType: wallet.walletType,
    symbol: watcher.symbol,
    side: setup.direction === 'LONG' ? 'BUY' : 'SELL',
    quantity: dynamicSize.quantity.toFixed(8),
    orderType,
    limitPrice: useLimit ? setup.limitEntryPrice : undefined,
  });

  try {
    const configLeverageForQty = dynamicSize.isAdd ? 1 : config.leverage ?? 1;
    const adjustedQuantity = watcher.marketType === 'FUTURES'
      ? dynamicSize.quantity / configLeverageForQty
      : dynamicSize.quantity;

    if (watcher.marketType === 'FUTURES') {
      log('> Quantity adjusted for leverage', {
        originalQuantity: dynamicSize.quantity,
        adjustedQuantity,
        leverage: configLeverageForQty,
      });
    }

    if (!(await isWalletActive(watcher.walletId))) {
      log('! Wallet is inactive, entry skipped', { walletId: watcher.walletId, symbol: watcher.symbol });
      return null;
    }

    if (!(await isAutoTradingEnabled(watcher.walletId))) {
      log('! Auto-trading was switched off, entry skipped', { walletId: watcher.walletId, symbol: watcher.symbol });
      return null;
    }

    const side = setup.direction === 'LONG' ? 'BUY' : 'SELL';
    const orderResult = await sendAutomaticEntry({
      wallet,
      symbol: watcher.symbol,
      marketType: watcher.marketType,
      side,
      turn,
      send: () => autoTradingService.executeBinanceOrder(
        wallet,
        {
          symbol: watcher.symbol,
          side,
          type: orderType,
          quantity: adjustedQuantity,
          price: useLimit ? setup.limitEntryPrice : undefined,
          timeInForce: useLimit ? 'GTC' : undefined,
        },
        watcher.marketType
      ),
    });

    entryOrderId = orderResult.orderId;
    actualEntryPrice = parseFloat(orderResult.price) || setup.entryPrice;
    actualQuantity = parseFloat(orderResult.executedQty) || adjustedQuantity;

    const orderFilled = parseFloat(orderResult.executedQty) > 0;

    log('✓ Binance order executed', {
      orderId: entryOrderId,
      executedQty: orderResult.executedQty,
      price: orderResult.price,
      orderType,
      filled: orderFilled,
    });

    if (!orderFilled) {
      log('! MARKET order not filled (executedQty=0) - aborting trade creation', {
        orderId: entryOrderId,
        symbol: watcher.symbol,
        orderType,
        executedQty: orderResult.executedQty,
      });
      return null;
    }

    const entryFillReading = orderFilled && entryOrderId && watcher.marketType === 'FUTURES'
      ? readEntryFill({ wallet, symbol: watcher.symbol, entryOrderId })
      : Promise.resolve(null);

    if (orderFilled && setup.stopLoss && effectiveTakeProfit) {
      const protectionResult = await protectionOrderHandler.placeProtectionOrders(
        watcher,
        setup,
        effectiveTakeProfit,
        wallet,
        actualQuantity
      );

      stopLossOrderId = protectionResult.stopLossOrderId;
      takeProfitOrderId = protectionResult.takeProfitOrderId;
      stopLossAlgoId = protectionResult.stopLossAlgoId;
      takeProfitAlgoId = protectionResult.takeProfitAlgoId;
      stopLossIsAlgo = protectionResult.stopLossIsAlgo;
      takeProfitIsAlgo = protectionResult.takeProfitIsAlgo;
      orderListId = protectionResult.orderListId;

      const hasStopLossProtection = stopLossOrderId !== null || stopLossAlgoId !== null;
      if (!hasStopLossProtection && entryOrderId !== null && orderFilled) {
        actualEntryPrice = (await entryFillReading)?.entryPrice ?? actualEntryPrice;
        const compensationResult = await protectionOrderHandler.handleFailedProtection({
          watcher,
          setup,
          effectiveTakeProfit,
          wallet,
          actualEntryPrice,
          actualQuantity,
          executionId,
          setupId,
          entryOrderId,
          stopLossRefusal: protectionResult.stopLossRefusal,
        });
        if (compensationResult.shouldReturn) return null;
      }
    } else if (orderFilled && setup.stopLoss) {
      const slResult = await protectionOrderHandler.placeSingleStopLoss(
        wallet,
        watcher,
        setup,
        actualQuantity
      );

      stopLossOrderId = slResult.stopLossOrderId;
      stopLossAlgoId = slResult.stopLossAlgoId;
      stopLossIsAlgo = slResult.stopLossIsAlgo;

      const hasStopLossProtection = stopLossOrderId !== null || stopLossAlgoId !== null;
      if (!hasStopLossProtection && entryOrderId !== null && orderFilled) {
        actualEntryPrice = (await entryFillReading)?.entryPrice ?? actualEntryPrice;
        const compensationResult = await protectionOrderHandler.handleFailedProtection({
          watcher,
          setup,
          effectiveTakeProfit,
          wallet,
          actualEntryPrice,
          actualQuantity,
          executionId,
          setupId,
          entryOrderId,
          stopLossRefusal: slResult.stopLossRefusal,
        });
        if (compensationResult.shouldReturn) return null;
      }
    }

    const entryFill = await entryFillReading;
    actualEntryPrice = entryFill?.entryPrice ?? actualEntryPrice;
    actualEntryFee = entryFill?.entryFee ?? null;
  } catch (orderError) {
    log('✗ Failed to execute Binance order', {
      error: serializeError(orderError),
    });
    return null;
  }

  return {
    entryOrderId,
    actualEntryPrice,
    actualQuantity,
    actualEntryFee,
    stopLossOrderId,
    takeProfitOrderId,
    stopLossAlgoId,
    takeProfitAlgoId,
    stopLossIsAlgo,
    takeProfitIsAlgo,
    orderListId,
  };
};
