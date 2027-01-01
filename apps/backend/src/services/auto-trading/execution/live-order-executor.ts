import type { TradingSetup } from '@marketmind/types';
import { type Wallet } from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { toStoredAmount } from '../../../utils/stored-decimals';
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
import { protectionOrderHandler, type ProtectionOrderResult } from './protection-order-handler';
import { tradeRowOf } from './trade-row';
import type { ActiveWatcher } from '../types';
import { log } from '../utils';
import { areLevelsValidAt } from '../validation/entry-levels';

const ORDER_TYPE = 'MARKET';

type PlacedProtection = Omit<ProtectionOrderResult, 'stopLossRefusal'>;

export const NO_PROTECTION_PLACED: PlacedProtection = {
  stopLossOrderId: null,
  takeProfitOrderId: null,
  stopLossAlgoId: null,
  takeProfitAlgoId: null,
  stopLossIsAlgo: false,
  takeProfitIsAlgo: false,
  orderListId: null,
};

export interface LiveOrderResult extends PlacedProtection {
  entryOrderId: string | null;
  actualEntryPrice: number;
  actualQuantity: number;
  actualEntryFee: number | null;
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

const BENIGN_LEVERAGE_ERRORS = ['No need to change', 'leverage not changed', 'already set'];

const setLeverageAndMargin = async ({ watcher: { symbol }, wallet, config }: LiveEntry): Promise<boolean> => {
  const marginType = config.marginType ?? 'CROSSED';
  try {
    if (config.leverage != null) await autoTradingService.setFuturesLeverage(wallet, symbol, config.leverage);
    await autoTradingService.setFuturesMarginType(wallet, symbol, marginType);
    log('> Futures leverage/margin configured', { symbol, leverage: config.leverage ?? '(user-configured)', marginType });
    return true;
  } catch (leverageError) {
    const message = serializeError(leverageError);
    const isBenign = BENIGN_LEVERAGE_ERRORS.some((benignError) => message.includes(benignError));
    if (isBenign) log('> Futures leverage/margin already configured (skipping)', { symbol, message });
    else log('✗ Failed to configure leverage/margin, aborting entry', { error: message });
    return isBenign;
  }
};

const holdsOnlyOpenTrades = async ({ watcher: { walletId, symbol }, wallet }: LiveEntry): Promise<boolean> => {
  try {
    const position = await getFuturesClient(wallet).getPosition(symbol);
    return await openTradesAddUpToPosition({ walletId, symbol, position });
  } catch (positionError) {
    log('✗ Failed to read the position on the exchange, aborting entry', { symbol, error: serializeError(positionError) });
    return false;
  }
};

const isEntryAllowed = async ({ walletId, symbol }: ActiveWatcher): Promise<boolean> => {
  if (!(await isWalletActive(walletId))) {
    log('! Wallet is inactive, entry skipped', { walletId, symbol });
    return false;
  }

  if (!(await isAutoTradingEnabled(walletId))) {
    log('! Auto-trading was switched off, entry skipped', { walletId, symbol });
    return false;
  }
  return true;
};

interface SentEntry {
  entryOrderId: string;
  entryPrice: number;
  quantity: number;
  isFilled: boolean;
}

const sendEntryOrder = async (entry: LiveEntry, { turn, clientOrderId }: { turn: number; clientOrderId: string | null }): Promise<SentEntry> => {
  const { watcher: { symbol, marketType }, setup, wallet, dynamicSize: { quantity } } = entry;
  const side = setup.direction === 'LONG' ? 'BUY' : 'SELL';
  const { orderId, price, executedQty } = await sendAutomaticEntry({
    wallet,
    symbol,
    marketType,
    side,
    turn,
    send: () => autoTradingService.executeBinanceOrder(
      wallet,
      { symbol, side, type: ORDER_TYPE, quantity, clientOrderId: clientOrderId ?? undefined },
      marketType
    ),
  });
  const isFilled = parseFloat(executedQty) > 0;
  log('✓ Binance order executed', { orderId, executedQty, price, orderType: ORDER_TYPE, filled: isFilled });
  if (!isFilled) {
    log('! MARKET order not filled (executedQty=0) - aborting trade creation', { orderId, symbol, orderType: ORDER_TYPE, executedQty });
  }
  return { entryOrderId: orderId, entryPrice: parseFloat(price) || setup.entryPrice, quantity: parseFloat(executedQty) || quantity, isFilled };
};

const placeProtection = async (entry: LiveEntry, quantity: number): Promise<ProtectionOrderResult | null> => {
  const { watcher, setup, effectiveTakeProfit, wallet } = entry;
  const { stopLoss } = setup;
  if (!stopLoss) return null;

  const setupWithStop = { ...setup, stopLoss };
  if (effectiveTakeProfit) return protectionOrderHandler.placeProtectionOrders(watcher, setupWithStop, effectiveTakeProfit, wallet, quantity);
  return { ...NO_PROTECTION_PLACED, ...await protectionOrderHandler.placeSingleStopLoss(wallet, watcher, setupWithStop, quantity) };
};

const settleEntry = async (entry: LiveEntry, sent: SentEntry): Promise<LiveOrderResult | null> => {
  const { watcher, setup, effectiveTakeProfit, wallet, executionId, setupId } = entry;
  const { entryOrderId, quantity } = sent;
  const fillReading = entryOrderId && watcher.marketType === 'FUTURES'
    ? readEntryFill({ wallet, symbol: watcher.symbol, entryOrderId })
    : Promise.resolve(null);

  const { stopLossRefusal, ...protection } = await placeProtection(entry, quantity) ?? { ...NO_PROTECTION_PLACED, stopLossRefusal: null };
  const isStopMissing = Boolean(setup.stopLoss) && protection.stopLossOrderId === null && protection.stopLossAlgoId === null;
  if (isStopMissing) {
    const { shouldReturn } = await protectionOrderHandler.handleFailedProtection({
      watcher,
      setup,
      effectiveTakeProfit,
      wallet,
      actualEntryPrice: (await fillReading)?.entryPrice ?? sent.entryPrice,
      actualQuantity: quantity,
      executionId,
      setupId,
      entryOrderId,
      stopLossRefusal,
      placedTarget: { algoId: protection.takeProfitAlgoId, orderId: protection.takeProfitOrderId },
    });
    if (shouldReturn) return null;
  }

  const fill = await fillReading;
  return {
    ...protection,
    entryOrderId,
    actualEntryPrice: fill?.entryPrice ?? sent.entryPrice,
    actualQuantity: quantity,
    actualEntryFee: fill?.entryFee ?? null,
  };
};

const sendAndProtect = async (entry: LiveEntry, turn: number): Promise<LiveOrderResult | null> => {
  const { watcher, setup, effectiveTakeProfit, config, dynamicSize: { quantity }, setupId } = entry;
  const intendedEntryId = watcher.marketType === 'FUTURES' ? generateFuturesClientOrderId() : null;
  let isAccepted = false;
  const coolDown = () => coolDownFailedEntry({ watcher, setup, executionId: entry.executionId, config });
  const endFailedEntry = async (): Promise<null> => {
    if (intendedEntryId) await forgetIntendedEntry(intendedEntryId);
    await coolDown();
    return null;
  };

  try {
    if (!(await isEntryAllowed(watcher))) return null;

    if (intendedEntryId) {
      await storeIntendedEntry({
        ...tradeRowOf({ watcher, setup, takeProfit: effectiveTakeProfit, setupId, config, entryPrice: setup.entryPrice, quantity }),
        clientOrderId: intendedEntryId,
      });
    }

    const sent = await sendEntryOrder(entry, { turn, clientOrderId: intendedEntryId });
    isAccepted = true;
    const settled = sent.isFilled ? await settleEntry(entry, sent) : null;
    return settled ? { ...settled, intendedEntryId } : await endFailedEntry();
  } catch (orderError) {
    log('✗ Failed to execute Binance order', { error: serializeError(orderError) });
    if (!isAccepted && !isSubmitOutcomeUnknown(orderError)) return endFailedEntry();
    await coolDown();
    return null;
  }
};

export const executeLiveOrder = async (entry: LiveEntry): Promise<LiveOrderResult | null> => {
  const { watcher, setup, wallet, config, dynamicSize, executionId } = entry;
  const turn = takeTurn();

  if (watcher.marketType === 'FUTURES') {
    if (!(await holdsOnlyOpenTrades(entry))) return null;
    if (!(await setLeverageAndMargin(entry))) {
      await coolDownFailedEntry({ watcher, setup, executionId, config });
      return null;
    }
  }

  log(`> LIVE EXECUTION - Placing ${ORDER_TYPE} order on Binance`, {
    walletType: wallet.walletType,
    symbol: watcher.symbol,
    side: setup.direction === 'LONG' ? 'BUY' : 'SELL',
    quantity: toStoredAmount(dynamicSize.quantity),
    orderType: ORDER_TYPE,
  });

  return (await isStillWorthEntering(entry)) ? sendAndProtect(entry, turn) : null;
};
