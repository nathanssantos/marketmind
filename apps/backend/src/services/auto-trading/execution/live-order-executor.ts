import type { TradingSetup } from '@marketmind/types';
import { type Wallet } from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { autoTradingService } from '../auto-trading';
import { getFuturesClient } from '../../../exchange';
import { feeInQuoteAsset } from '../../wallets/commission-in-quote-asset';
import { isAutoTradingEnabled, isWalletActive } from '../../database/walletQueries';
import { positionMonitorService } from '../../position-monitor';
import type { EffectiveAutoTradingConfig } from '../profile-applicator';
import { openTradesAddUpToPosition, sendAutomaticEntry } from '../../trading/automatic-entry-record';
import { forgetIntendedEntry, storeIntendedEntry } from '../../trading/intended-entry';
import { generateFuturesClientOrderId, isSubmitOutcomeUnknown } from '../../trading/submit-outcome-recovery';
import type { WatcherLogBuffer } from '../watcher-batch-logger';
import { takeTurn } from '../../executions/write-op-mutex';
import { coolDownFailedEntry } from './failed-entry-cooldown';
import { protectionOrderHandler } from './protection-order-handler';
import { tradeRowOf } from './trade-row';
import type { ActiveWatcher } from '../types';
import { log } from '../utils';
import { areLevelsValidAt } from '../validation/entry-levels';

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
  intendedEntryId?: string | null;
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

export interface LiveEntry {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  effectiveTakeProfit: number | undefined;
  wallet: Wallet;
  config: EffectiveAutoTradingConfig;
  dynamicSize: { quantity: number; sizePercent: number; reason?: string };
  executionId: string;
  setupId: string;
  orderType: 'MARKET';
  useLimit: boolean;
  logBuffer: WatcherLogBuffer;
}

const isStillWorthEntering = async ({ watcher, setup, effectiveTakeProfit, config, logBuffer }: LiveEntry): Promise<boolean> => {
  try {
    const entryPrice = await positionMonitorService.getCurrentPrice(watcher.symbol, watcher.marketType);
    if (entryPrice > 0) return areLevelsValidAt({ setup, takeProfit: effectiveTakeProfit, entryPrice, config, logBuffer });
  } catch (priceError) {
    log('✗ Failed to read the current price', { symbol: watcher.symbol, error: serializeError(priceError) });
  }
  logBuffer.addRejection({ setupType: setup.type, direction: setup.direction, reason: 'Current price not available' });
  return false;
};

export const executeLiveOrder = async (entry: LiveEntry): Promise<LiveOrderResult | null> => {
  const { watcher, setup, effectiveTakeProfit, wallet, config, dynamicSize, executionId, setupId, orderType, useLimit } = entry;
  let isAccepted = false;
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
  const intendedEntryId = watcher.marketType === 'FUTURES' ? generateFuturesClientOrderId() : null;
  const endFailedEntry = async (): Promise<null> => {
    if (intendedEntryId) await forgetIntendedEntry(intendedEntryId);
    await coolDownFailedEntry({ watcher, setup, executionId, config });
    return null;
  };

  if (watcher.marketType === 'FUTURES') {
    try {
      const position = await getFuturesClient(wallet).getPosition(watcher.symbol);
      if (!(await openTradesAddUpToPosition({ walletId: watcher.walletId, symbol: watcher.symbol, position }))) return null;
    } catch (positionError) {
      log('✗ Failed to read the position on the exchange, aborting entry', { symbol: watcher.symbol, error: serializeError(positionError) });
      return null;
    }

    const marginType = config.marginType ?? 'CROSSED';

    try {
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
        marginType
      );

      log('> Futures leverage/margin configured', {
        symbol: watcher.symbol,
        leverage: config.leverage ?? '(user-configured)',
        marginType,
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
        await coolDownFailedEntry({ watcher, setup, executionId, config });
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

  if (!(await isStillWorthEntering(entry))) return null;

  try {
    if (!(await isWalletActive(watcher.walletId))) {
      log('! Wallet is inactive, entry skipped', { walletId: watcher.walletId, symbol: watcher.symbol });
      return null;
    }

    if (!(await isAutoTradingEnabled(watcher.walletId))) {
      log('! Auto-trading was switched off, entry skipped', { walletId: watcher.walletId, symbol: watcher.symbol });
      return null;
    }

    if (intendedEntryId) {
      await storeIntendedEntry({
        ...tradeRowOf({ watcher, setup, takeProfit: effectiveTakeProfit, setupId, config, entryPrice: setup.entryPrice, quantity: dynamicSize.quantity }),
        clientOrderId: intendedEntryId,
      });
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
          quantity: dynamicSize.quantity,
          price: useLimit ? setup.limitEntryPrice : undefined,
          timeInForce: useLimit ? 'GTC' : undefined,
          clientOrderId: intendedEntryId ?? undefined,
        },
        watcher.marketType
      ),
    });

    isAccepted = true;
    entryOrderId = orderResult.orderId;
    actualEntryPrice = parseFloat(orderResult.price) || setup.entryPrice;
    actualQuantity = parseFloat(orderResult.executedQty) || dynamicSize.quantity;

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
      return await endFailedEntry();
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
          placedTarget: { algoId: protectionResult.takeProfitAlgoId, orderId: protectionResult.takeProfitOrderId },
        });
        if (compensationResult.shouldReturn) return await endFailedEntry();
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
        if (compensationResult.shouldReturn) return await endFailedEntry();
      }
    }

    const entryFill = await entryFillReading;
    actualEntryPrice = entryFill?.entryPrice ?? actualEntryPrice;
    actualEntryFee = entryFill?.entryFee ?? null;
  } catch (orderError) {
    log('✗ Failed to execute Binance order', {
      error: serializeError(orderError),
    });
    if (!isAccepted && !isSubmitOutcomeUnknown(orderError)) return endFailedEntry();
    await coolDownFailedEntry({ watcher, setup, executionId, config });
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
    intendedEntryId,
  };
};
