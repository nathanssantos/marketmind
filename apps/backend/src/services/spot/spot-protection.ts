import type { NoticeTranslation } from '@marketmind/types';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '../../constants';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import { errorOfTheExchange } from '../binance/binance-error-handler';
import { roundToDecimals } from '../../utils/formatters';
import { badRequest, conflict } from '../../utils/trpc-errors';
import { BinanceIpBannedError, BinanceNetworkOutageError, guardBinanceCall } from '../binance/binance-api-cache';
import { createBinanceClient } from '../binance/binance-client';
import { isOrderNotFound } from '../binance/binance-errors';
import { ORDER_REQUEST_LIMIT_MS, withinReadLimit, withinTimeLimit } from '../binance/bounded-exchange-call';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { logger, serializeError } from '../../logging/logger';
import { notifyProtectionGoneOnce } from '../order-sync/order-sync-vanished-protection';
import { broadcastStoredExecution, tellTheScreen } from '../executions/stored-execution-broadcast';
import { ENDED_ORDER_STATUSES } from '../trading/ended-order-statuses';
import { isSubmitOutcomeUnknown, SubmitOutcomeUnreadError } from '../trading/submit-outcome-recovery';
import { withWriteLock } from '../executions/write-op-mutex';
import { findOpenSpotTrade } from './apply-spot-fills';
import { confirmSpotOrdersInTurn, inSpotTurn } from './confirm-spot-orders';
import { settleAcceptedSpotOrderInTurn, settleSpotOrderInTurn } from './settle-spot-order';
import {
  generateSpotClientOrderId,
  isSpotOrderIssuedByTheApp,
  readSpotSymbolRules,
  sendSpotExitPair,
  sendSpotOrder,
  type SpotOrderType,
  type SpotSymbolRules,
} from './spot-order-request';
import {
  listWorkingSpotOrders,
  NO_ORDERS_IN_PLACE,
  quantityLeftOf,
  readOpenSpotTrade,
  readSpotOrderRows,
  SPOT_ORDER_IN_DOUBT,
  storeSentSpotOrder,
  updateOpenSpotTrade,
  type SpotMarket,
} from './spot-trade-row';
import { CHECK_UNCONFIRMED_ORDER_AFTER_MS } from './unconfirmed-order-times';

type ProtectionLevels = Pick<TradeExecution, 'stopLoss' | 'takeProfit'>;

export interface SpotProtectionChange {
  wallet: Wallet;
  executionId: string;
  levels: Partial<Record<ProtectionOrderField, number | null>>;
}

export const TRADE_CLOSED_MEANWHILE = 'The position closed while its protection was being changed.';
const NO_FREE_COINS_TO_PROTECT = 'Other sell orders already hold these coins. Cancel them first.';
const FIELDS = ['stopLoss', 'takeProfit'] as const satisfies readonly ProtectionOrderField[];
const ORDER_ID_COLUMN = { stopLoss: 'stopLossOrderId', takeProfit: 'takeProfitOrderId' } as const;
const NO_LEG = {
  stopLoss: { stopLoss: null, stopLossOrderId: null },
  takeProfit: { takeProfit: null, takeProfitOrderId: null },
} as const;

const linkedOrderIdsOf = ({ stopLossOrderId, takeProfitOrderId }: TradeExecution): string[] =>
  [stopLossOrderId, takeProfitOrderId].filter((orderId): orderId is string => orderId !== null);

const hasLevels = ({ stopLoss, takeProfit }: ProtectionLevels): boolean => stopLoss !== null || takeProfit !== null;

export const readSpotPrice = async (wallet: Wallet, symbol: string): Promise<number> => {
  const ticker = await withinReadLimit(guardBinanceCall(() => createBinanceClient(wallet).getSymbolPriceTicker({ symbol })));
  const [first] = Array.isArray(ticker) ? ticker : [ticker];
  return Number(first?.price);
};

export const cancelAndSettle = async ({ wallet, symbol }: SpotMarket, orderId: string): Promise<void> => {
  let refusal: Error | null = null;
  try {
    await withinTimeLimit(guardBinanceCall(() => createBinanceClient(wallet).cancelOrder({ symbol, orderId: Number(orderId) })), ORDER_REQUEST_LIMIT_MS);
  } catch (error) {
    if (!isOrderNotFound(error)) refusal = errorOfTheExchange(error);
  }
  const settled = await settleSpotOrderInTurn({ wallet, symbol, orderId });
  if (settled && !settled.hasEnded) throw refusal ?? new Error(`Order ${orderId} is still open on the exchange`);
};

const cancelUntouchedPair = async ({ wallet, symbol }: SpotMarket, orderIds: string[]): Promise<boolean> => {
  const [first] = orderIds;
  if (!first) return true;
  try {
    const answer = await withinTimeLimit(guardBinanceCall(() => createBinanceClient(wallet).cancelOrder({ symbol, orderId: Number(first) })), ORDER_REQUEST_LIMIT_MS);
    const reports = 'orderReports' in answer ? (answer.orderReports as typeof answer[]) : [answer];
    const isUntouched = orderIds.every((orderId) => reports.some((report) => String(report.orderId) === orderId && report.status === 'CANCELED' && Number(report.executedQty) === 0));
    if (!isUntouched) return false;
    await db.update(orders).set({ status: 'CANCELED', updateTime: Date.now() }).where(and(eq(orders.walletId, wallet.id), inArray(orders.orderId, orderIds)));
    return true;
  } catch (error) {
    logger.info({ walletId: wallet.id, symbol, orderIds, error: serializeError(error) }, '[SpotProtection] The cancel gave no complete answer, reading the orders');
    return false;
  }
};

export const releaseSpotProtectionInTurn = async (wallet: Wallet, trade: TradeExecution): Promise<TradeExecution | null> => {
  const market = { wallet, symbol: trade.symbol };
  const linked = linkedOrderIdsOf(trade);
  const ended = new Set((await readSpotOrderRows(wallet, linked)).filter(({ status }) => ENDED_ORDER_STATUSES.has(status)).map(({ orderId }) => orderId));
  const inPlace = linked.filter((orderId) => !ended.has(orderId));
  if (inPlace.length > 0) {
    await db.update(orders).set({ cancelRequestedAt: Date.now() }).where(and(eq(orders.walletId, wallet.id), inArray(orders.orderId, inPlace)));
    if (!(await cancelUntouchedPair(market, inPlace))) {
      for (const orderId of inPlace) await cancelAndSettle(market, orderId);
    }
  }
  return readOpenSpotTrade(trade.id);
};

const quantityToProtect = async (market: SpotMarket, trade: TradeExecution, { quantityAsSent }: SpotSymbolRules): Promise<string> => {
  const linked = linkedOrderIdsOf(trade);
  const promised = (await listWorkingSpotOrders(market))
    .filter(({ side, orderId }) => side === 'SELL' && !linked.includes(orderId))
    .reduce((total, order) => total + quantityLeftOf(order), 0);
  return quantityAsSent(Math.max(0, roundToDecimals(parseFloat(trade.quantity) - promised)));
};

const MAX_CHECKS_OF_AN_UNCONFIRMED_ORDER = 5;
const marketsToCheckSoon = new Set<string>();

export const checkUnconfirmedOrderSoon = (market: SpotMarket, checksLeft = MAX_CHECKS_OF_AN_UNCONFIRMED_ORDER): void => {
  const { wallet, symbol } = market;
  const key = `${wallet.id}:${symbol}`;
  if (marketsToCheckSoon.has(key)) return;
  marketsToCheckSoon.add(key);
  setTimeout(() => {
    marketsToCheckSoon.delete(key);
    withWriteLock(wallet.id, symbol, () => keepSpotProtectionInStepInTurn(market)).catch((error: unknown) => {
      logger.warn({ walletId: wallet.id, symbol, checksLeft, error: serializeError(error) }, '[SpotProtection] The unconfirmed order is still not resolved');
      if (checksLeft > 1) checkUnconfirmedOrderSoon(market, checksLeft - 1);
    });
  }, CHECK_UNCONFIRMED_ORDER_AFTER_MS).unref();
};

const TYPE_OF_LEG = { stopLoss: 'STOP_LOSS', takeProfit: 'TAKE_PROFIT' } as const;

const placeInTurn = async (wallet: Wallet, trade: TradeExecution, { stopLoss, takeProfit }: ProtectionLevels): Promise<TradeExecution> => {
  const { id, symbol } = trade;
  if (!hasLevels({ stopLoss, takeProfit })) return updateOpenSpotTrade(id, { stopLoss, takeProfit, ...NO_ORDERS_IN_PLACE });

  const rules = await readSpotSymbolRules(symbol);
  const quantity = await quantityToProtect({ wallet, symbol }, trade, rules);
  if (Number(quantity) === 0) throw badRequest(NO_FREE_COINS_TO_PROTECT);
  const sent = { stopLoss: stopLoss === null ? null : rules.priceAsSent(Number(stopLoss)), takeProfit: takeProfit === null ? null : rules.priceAsSent(Number(takeProfit)) };
  const clientOrderIds = { stopLoss: generateSpotClientOrderId(), takeProfit: generateSpotClientOrderId() };

  const send = async (): Promise<Partial<Record<ProtectionOrderField, string>>> => {
    if (sent.stopLoss !== null && sent.takeProfit !== null) {
      const pair = await sendSpotExitPair(wallet, { symbol, quantity, stopLoss: sent.stopLoss, takeProfit: sent.takeProfit, clientOrderIds });
      return { stopLoss: pair.stopLossOrderId, takeProfit: pair.takeProfitOrderId };
    }
    const field: ProtectionOrderField = sent.stopLoss === null ? 'takeProfit' : 'stopLoss';
    const order = await sendSpotOrder(wallet, { symbol, side: 'SELL', type: TYPE_OF_LEG[field], quantity, stopPrice: sent[field] ?? undefined }, clientOrderIds[field]);
    return { [field]: order.orderId };
  };
  const keep = async (orderIds: Partial<Record<ProtectionOrderField, string>>, status: string): Promise<TradeExecution> => {
    for (const field of FIELDS) {
      const orderId = orderIds[field];
      if (sent[field] === null || !orderId) continue;
      await storeSentSpotOrder(wallet, { orderId, symbol, side: 'SELL', type: TYPE_OF_LEG[field], quantity, stopPrice: sent[field], status, time: Date.now() }, { status });
    }
    const linkOf = (field: ProtectionOrderField): string | null => (sent[field] === null ? null : orderIds[field] ?? null);
    return updateOpenSpotTrade(id, { ...NO_ORDERS_IN_PLACE, ...sent, stopLossOrderId: linkOf('stopLoss'), takeProfitOrderId: linkOf('takeProfit') });
  };

  try {
    const placed = await keep(await send(), 'NEW');
    logger.info({ walletId: wallet.id, executionId: id, symbol, quantity, ...sent }, '[SpotProtection] Stop and target placed');
    return placed;
  } catch (error) {
    if (error instanceof SubmitOutcomeUnreadError) {
      await keep(clientOrderIds, SPOT_ORDER_IN_DOUBT);
      checkUnconfirmedOrderSoon({ wallet, symbol });
    }
    throw error;
  }
};

const isTemporary = (error: unknown): boolean =>
  error instanceof SubmitOutcomeUnreadError || error instanceof BinanceIpBannedError || error instanceof BinanceNetworkOutageError || isSubmitOutcomeUnknown(error);

class LostSalesNotReadError extends Error {
  constructor(cause: unknown) {
    super('The open orders could not be checked before placing the stop and the target', { cause });
    this.name = 'LostSalesNotReadError';
  }
}

const cancelSalesTheAppLostTrackOf = async (market: SpotMarket): Promise<number> => {
  const { wallet, symbol } = market;
  const open = await withinReadLimit(guardBinanceCall(() => createBinanceClient(wallet).getOpenOrders({ symbol })));
  const issued = open.filter((order) => order.side === 'SELL' && isSpotOrderIssuedByTheApp(order));
  const known = new Set((await readSpotOrderRows(wallet, issued.map(({ orderId }) => String(orderId)))).map(({ orderId }) => orderId));
  const lost = issued.filter(({ orderId }) => !known.has(String(orderId)));
  for (const { orderId: lostOrderId, side, type, origQty, price, stopPrice, status, time } of lost) {
    const orderId = String(lostOrderId);
    logger.warn({ walletId: wallet.id, symbol, orderId }, '[SpotProtection] Cancelling a sell order of the app that was never confirmed');
    await storeSentSpotOrder(
      wallet,
      { orderId, symbol, side, type: type as SpotOrderType, quantity: String(origQty), status, time },
      { price: String(Number(price) > 0 ? price : stopPrice), cancelRequestedAt: Date.now() },
    );
    await cancelAndSettle(market, orderId);
  }
  return lost.length;
};

const placeClearingTheWay = async (wallet: Wallet, trade: TradeExecution, levels: ProtectionLevels): Promise<TradeExecution> => {
  try {
    return await placeInTurn(wallet, trade, levels);
  } catch (error) {
    if (isTemporary(error)) throw error;
    const cancelled = await cancelSalesTheAppLostTrackOf({ wallet, symbol: trade.symbol }).catch((checkError: unknown) => {
      throw new LostSalesNotReadError(checkError);
    });
    if (cancelled === 0) throw error;
    const current = await readOpenSpotTrade(trade.id);
    if (!current) throw conflict(TRADE_CLOSED_MEANWHILE);
    return placeInTurn(wallet, current, levels);
  }
};

const staysForTheNextPass = (error: unknown): boolean => isTemporary(error) || error instanceof LostSalesNotReadError;

const tradesAnnouncedWithoutProtection = new Set<string>();

interface MissingProtection {
  trade: TradeExecution;
  message: string;
  translation: NoticeTranslation;
}

const alertOf = ({ trade: { id, walletId, symbol, side }, message, translation }: MissingProtection): void =>
  tellTheScreen(walletId, (socket) => socket.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.ORDER_REJECTED,
    level: RISK_ALERT_LEVELS.CRITICAL,
    positionId: id,
    symbol,
    message,
    translation,
    data: { side },
    timestamp: Date.now(),
  }));

const NAME_OF_LEG = { stopLoss: 'stop loss', takeProfit: 'take profit' } as const;
const REFUSED_KEY = { stopLoss: 'stopRejected', takeProfit: 'targetRejected' } as const;
const NOT_PLACED_YET_KEY = { stopLoss: 'stopResizeFailed', takeProfit: 'targetResizeFailed' } as const;
const NOT_CONFIRMED_KEY = { stopLoss: 'stopNotConfirmed', takeProfit: 'targetNotConfirmed' } as const;
const NOT_MOVED_KEY = { stopLoss: 'stopNotMoved', takeProfit: 'targetNotMoved' } as const;

const mainLegOf = ({ stopLoss }: ProtectionLevels): ProtectionOrderField => (stopLoss === null ? 'takeProfit' : 'stopLoss');

const announceRefusedProtection = (trade: TradeExecution, field: ProtectionOrderField, reason: string): void => {
  const { symbol, side } = trade;
  alertOf({
    trade,
    message: `${symbol} ${side}: the exchange refused the ${NAME_OF_LEG[field]} order. The position no longer has it. Set it again. Reason: ${reason}`,
    translation: { key: REFUSED_KEY[field], params: { symbol, side, reason } },
  });
};

const announceProtectionNotPlacedYet = (trade: TradeExecution, field: ProtectionOrderField, reason: string): void => {
  if (tradesAnnouncedWithoutProtection.has(trade.id)) return;
  tradesAnnouncedWithoutProtection.add(trade.id);
  const { symbol, quantity } = trade;
  alertOf({
    trade,
    message: `${symbol}: the ${NAME_OF_LEG[field]} could not be resized to the ${quantity} position. The app will try again. Reason: ${reason}`,
    translation: { key: NOT_PLACED_YET_KEY[field], params: { symbol, quantity, reason } },
  });
};

const announceProtectionNotConfirmed = (trade: TradeExecution, field: ProtectionOrderField): void => {
  if (tradesAnnouncedWithoutProtection.has(trade.id)) return;
  tradesAnnouncedWithoutProtection.add(trade.id);
  const { symbol } = trade;
  alertOf({
    trade,
    message: `${symbol}: the exchange has not confirmed the ${NAME_OF_LEG[field]} yet. The position may be without it. The app checks again in a few seconds.`,
    translation: { key: NOT_CONFIRMED_KEY[field], params: { symbol } },
  });
};

const isSameLevel = (one: string | null, other: string | null): boolean => (one === null || other === null ? one === other : Number(one) === Number(other));

const announceNewLevelsRefused = (trade: TradeExecution, refused: ProtectionLevels, kept: ProtectionLevels, reason: string): void => {
  for (const field of FIELDS) {
    const to = refused[field];
    const from = kept[field];
    if (to === null || isSameLevel(to, from)) continue;
    if (from === null) {
      announceRefusedProtection(trade, field, reason);
      continue;
    }
    const params = { symbol: trade.symbol, to: String(Number(to)), from: String(Number(from)), reason };
    alertOf({
      trade,
      message: `${params.symbol}: the ${NAME_OF_LEG[field]} was not moved to ${params.to} and stays at ${params.from}. Reason: ${reason}`,
      translation: { key: NOT_MOVED_KEY[field], params },
    });
  }
};

const passedLevelOf = ({ stopLoss, takeProfit }: ProtectionLevels, price: number): ProtectionOrderField | null => {
  if (stopLoss !== null && price <= Number(stopLoss)) return 'stopLoss';
  if (takeProfit !== null && price >= Number(takeProfit)) return 'takeProfit';
  return null;
};

const sellAtThePassedLevel = async (wallet: Wallet, trade: TradeExecution, inForce: ProtectionLevels): Promise<boolean> => {
  const { id, symbol } = trade;
  if (!hasLevels(inForce)) return false;
  const passed = passedLevelOf(inForce, await readSpotPrice(wallet, symbol));
  if (!passed) return false;
  const quantity = await quantityToProtect({ wallet, symbol }, trade, await readSpotSymbolRules(symbol));
  if (Number(quantity) === 0) return false;
  logger.warn({ walletId: wallet.id, executionId: id, symbol, quantity, passed, ...inForce }, '[SpotProtection] The price passed the level while its order was being replaced, selling now');
  const request = { symbol, side: 'SELL', type: 'MARKET', quantity } as const;
  try {
    const sale = await sendSpotOrder(wallet, request);
    await storeSentSpotOrder(wallet, sale, { price: inForce[passed] });
    await updateOpenSpotTrade(id, { [ORDER_ID_COLUMN[passed]]: sale.orderId });
    await settleAcceptedSpotOrderInTurn({ wallet, symbol, orderId: sale.orderId });
  } catch (error) {
    if (!(error instanceof SubmitOutcomeUnreadError)) throw error;
    const { clientOrderId: orderId } = error;
    await storeSentSpotOrder(wallet, { ...request, orderId, status: SPOT_ORDER_IN_DOUBT, time: Date.now() }, { status: SPOT_ORDER_IN_DOUBT, price: inForce[passed] });
    await updateOpenSpotTrade(id, { [ORDER_ID_COLUMN[passed]]: orderId });
    checkUnconfirmedOrderSoon({ wallet, symbol });
    announceProtectionNotConfirmed(trade, passed);
  }
  return true;
};

const areSameLevels = (one: ProtectionLevels, other: ProtectionLevels): boolean => FIELDS.every((field) => isSameLevel(one[field], other[field]));

const placeOrWarn = async (wallet: Wallet, trade: TradeExecution, levels: ProtectionLevels, inForce: ProtectionLevels): Promise<boolean> => {
  try {
    await placeClearingTheWay(wallet, trade, levels);
    tradesAnnouncedWithoutProtection.delete(trade.id);
    return true;
  } catch (error) {
    const reason = serializeError(error);
    logger.error({ walletId: wallet.id, executionId: trade.id, symbol: trade.symbol, ...levels, error: reason }, '[SpotProtection] Stop and target could not be placed');
    const current = await readOpenSpotTrade(trade.id);
    if (!current) return false;
    if (error instanceof SubmitOutcomeUnreadError) {
      announceProtectionNotConfirmed(current, mainLegOf(levels));
      return false;
    }

    const wasSold = await sellAtThePassedLevel(wallet, current, inForce).catch((saleError: unknown) => {
      logger.error({ executionId: trade.id, error: serializeError(saleError) }, '[SpotProtection] The sale at the passed level failed');
      return 'NOT_KNOWN' as const;
    });
    if (wasSold === true) return false;
    if (wasSold === 'NOT_KNOWN' || staysForTheNextPass(error)) {
      announceProtectionNotPlacedYet(current, mainLegOf(levels), reason);
      return false;
    }
    if (hasLevels(inForce) && !areSameLevels(levels, inForce)) {
      const restored = await updateOpenSpotTrade(current.id, inForce);
      const isKept = await placeOrWarn(wallet, restored, inForce, inForce);
      if (isKept) announceNewLevelsRefused(restored, levels, inForce, reason);
      return isKept;
    }
    await updateOpenSpotTrade(current.id, { ...NO_ORDERS_IN_PLACE, stopLoss: null, takeProfit: null });
    announceRefusedProtection(current, mainLegOf(levels), reason);
    return false;
  }
};

const wasCancelledByTheApp = ({ status, cancelRequestedAt }: Order): boolean => cancelRequestedAt !== null && status !== 'FILLED';

const hasSold = ({ executedQty }: Order): boolean => Number(executedQty) > 0;

const noticeOrdersRemovedElsewhere = async (market: SpotMarket, trade: TradeExecution): Promise<TradeExecution | null> => {
  const { wallet, symbol } = market;
  const isGone = (row: Order): boolean => ENDED_ORDER_STATUSES.has(row.status) && !wasCancelledByTheApp(row);
  const rows = await readSpotOrderRows(wallet, linkedOrderIdsOf(trade));
  if (rows.some(hasSold) || !rows.some(isGone)) return trade;

  for (const { orderId, status } of rows) {
    if (!ENDED_ORDER_STATUSES.has(status)) await settleSpotOrderInTurn({ wallet, symbol, orderId });
  }
  const current = await readOpenSpotTrade(trade.id);
  if (!current) return null;

  const currentRows = await readSpotOrderRows(wallet, linkedOrderIdsOf(current));
  if (currentRows.some(hasSold)) return current;
  const goneIds = new Set(currentRows.filter(isGone).map(({ orderId }) => orderId));
  const gone = FIELDS.filter((field) => goneIds.has(current[ORDER_ID_COLUMN[field]] ?? ''));
  for (const field of gone) notifyProtectionGoneOnce({ position: current, field, orderId: current[ORDER_ID_COLUMN[field]] ?? '' });
  return updateOpenSpotTrade(current.id, gone.reduce<Partial<TradeExecution>>((columns, field) => ({ ...columns, ...NO_LEG[field] }), {}));
};

const isLegInStep = (level: string | null, orderId: string | null, rows: Order[], quantity: string): boolean => {
  if (level === null) return orderId === null;
  const row = rows.find((candidate) => candidate.orderId === orderId);
  return row !== undefined && !ENDED_ORDER_STATUSES.has(row.status) && Number(row.price) === Number(level) && Number(row.origQty) === Number(quantity);
};

const cancelBuysLeftAfterTheClose = async (market: SpotMarket): Promise<number> => {
  const { wallet, symbol } = market;
  const [closed] = await db
    .select({ recordedAt: tradeExecutions.closedAt, soldAt: orders.updateTime })
    .from(tradeExecutions)
    .leftJoin(orders, and(eq(orders.walletId, tradeExecutions.walletId), eq(orders.orderId, tradeExecutions.exitOrderId)))
    .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.symbol, symbol), eq(tradeExecutions.marketType, 'SPOT'), eq(tradeExecutions.status, 'closed')))
    .orderBy(desc(tradeExecutions.closedAt))
    .limit(1);
  const closedAt = closed?.soldAt ?? closed?.recordedAt?.getTime();
  if (closedAt === undefined) return 0;
  const left = (await listWorkingSpotOrders(market)).filter(({ side, time }) => side === 'BUY' && (time ?? closedAt) < closedAt);
  for (const { orderId } of left) await cancelAndSettle(market, orderId);
  return left.length;
};

const isStillReceivingCoins = async (market: SpotMarket, { stopLoss, takeProfit }: ProtectionLevels, quantity: string, minNotional: number): Promise<boolean> => {
  const lowestLevel = Math.min(...[stopLoss, takeProfit].filter((level): level is string => level !== null).map(Number));
  if (Number(quantity) * lowestLevel >= minNotional) return false;
  return (await listWorkingSpotOrders(market)).some(({ side, executedQty }) => side === 'BUY' && Number(executedQty) > 0);
};

const levelsInForce = ({ stopLossOrderId, takeProfitOrderId }: TradeExecution, rows: Order[]): ProtectionLevels => ({
  stopLoss: rows.find(({ orderId }) => orderId === stopLossOrderId)?.price ?? null,
  takeProfit: rows.find(({ orderId }) => orderId === takeProfitOrderId)?.price ?? null,
});

const giveUpProtectionThatRan = async (trade: TradeExecution): Promise<void> => {
  const { id: executionId, walletId, symbol } = trade;
  logger.info({ walletId, executionId, symbol }, '[SpotProtection] The stop or target ran and other sell orders hold the rest');
  for (const field of FIELDS) {
    const orderId = trade[ORDER_ID_COLUMN[field]];
    if (trade[field] !== null && orderId !== null) notifyProtectionGoneOnce({ position: trade, field, orderId });
  }
  await updateOpenSpotTrade(executionId, { ...NO_ORDERS_IN_PLACE, stopLoss: null, takeProfit: null });
};

const hasBoughtWhileClosing = async (market: SpotMarket): Promise<boolean> =>
  (await cancelBuysLeftAfterTheClose(market)) > 0
  && (await findOpenSpotTrade(db, { walletId: market.wallet.id, symbol: market.symbol })) !== undefined;

export const keepSpotProtectionInStepInTurn = async (market: SpotMarket): Promise<void> => {
  const { wallet, symbol } = market;
  await confirmSpotOrdersInTurn(market);
  const found = await findOpenSpotTrade(db, { walletId: wallet.id, symbol });
  if (!found) {
    if (await hasBoughtWhileClosing(market)) await keepSpotProtectionInStepInTurn(market);
    return;
  }
  const trade = await noticeOrdersRemovedElsewhere(market, found);
  if (!trade) return;

  const rows = await readSpotOrderRows(wallet, linkedOrderIdsOf(trade));
  const isSelling = rows.some((row) => hasSold(row) && !ENDED_ORDER_STATUSES.has(row.status));
  if (isSelling) return;
  const rules = await readSpotSymbolRules(symbol);
  const quantity = await quantityToProtect(market, trade, rules);
  const isInStep = isLegInStep(trade.stopLoss, trade.stopLossOrderId, rows, quantity) && isLegInStep(trade.takeProfit, trade.takeProfitOrderId, rows, quantity);
  if (isInStep) {
    tradesAnnouncedWithoutProtection.delete(trade.id);
    return;
  }

  const inForce = levelsInForce(trade, rows);
  if (Number(quantity) === 0 && rows.some(hasSold)) {
    await giveUpProtectionThatRan(trade);
    return;
  }
  if (Number(quantity) === 0 || (!hasLevels(inForce) && (await isStillReceivingCoins(market, trade, quantity, rules.minNotional)))) {
    logger.info({ walletId: wallet.id, executionId: trade.id, symbol, quantity }, '[SpotProtection] Not enough free coins for a stop or a target yet');
    return;
  }
  const released = await releaseSpotProtectionInTurn(wallet, trade);
  if (released) await placeOrWarn(wallet, released, released, inForce);
};

const refuseLevelsAlreadyPassed = async (wallet: Wallet, symbol: string, levels: ProtectionLevels): Promise<void> => {
  const price = await readSpotPrice(wallet, symbol);
  const passed = passedLevelOf(levels, price);
  if (passed === 'stopLoss') throw badRequest(`The stop loss must be below the current price (${price}).`);
  if (passed === 'takeProfit') throw badRequest(`The take profit must be above the current price (${price}).`);
};

const changeWaitingEntry = async ({ executionId, levels }: SpotProtectionChange, symbol: string): Promise<TradeExecution | null> => {
  const { priceAsSent } = await readSpotSymbolRules(symbol);
  const columns: Partial<TradeExecution> = Object.fromEntries(
    Object.entries(levels).map(([field, level]) => [field, level === null ? null : priceAsSent(level)])
  );
  const [stored] = await db
    .update(tradeExecutions)
    .set({ ...columns, updatedAt: new Date() })
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'pending')))
    .returning();
  if (stored) broadcastStoredExecution(stored);
  return stored ?? null;
};

const changeInTurn = async (change: SpotProtectionChange): Promise<TradeExecution> => {
  const { wallet, executionId, levels } = change;
  const trade = await readOpenSpotTrade(executionId);
  if (!trade) throw conflict(TRADE_CLOSED_MEANWHILE);
  const { priceAsSent } = await readSpotSymbolRules(trade.symbol);
  const levelOf = (field: ProtectionOrderField): string | null => {
    const requested = levels[field];
    if (requested === undefined) return trade[field];
    return requested === null ? null : priceAsSent(requested);
  };
  const wanted: ProtectionLevels = { stopLoss: levelOf('stopLoss'), takeProfit: levelOf('takeProfit') };
  const requested: ProtectionLevels = { stopLoss: levels.stopLoss ? wanted.stopLoss : null, takeProfit: levels.takeProfit ? wanted.takeProfit : null };
  if (hasLevels(requested)) await refuseLevelsAlreadyPassed(wallet, trade.symbol, requested);

  try {
    const released = await releaseSpotProtectionInTurn(wallet, trade);
    if (!released) throw conflict(TRADE_CLOSED_MEANWHILE);
    const changed = await placeClearingTheWay(wallet, released, wanted);
    tradesAnnouncedWithoutProtection.delete(trade.id);
    return changed;
  } catch (error) {
    if (!(error instanceof SubmitOutcomeUnreadError)) {
      await keepSpotProtectionInStepInTurn({ wallet, symbol: trade.symbol }).catch((restoreError: unknown) => {
        logger.error({ executionId, error: serializeError(restoreError) }, '[SpotProtection] The earlier stop and target were not put back, the next pass tries again');
      });
    }
    throw errorOfTheExchange(error);
  }
};

export const changeSpotProtection = async (change: SpotProtectionChange): Promise<TradeExecution> => {
  const [trade] = await db.select({ symbol: tradeExecutions.symbol }).from(tradeExecutions).where(eq(tradeExecutions.id, change.executionId)).limit(1);
  if (!trade) throw conflict(TRADE_CLOSED_MEANWHILE);
  return inSpotTurn({ wallet: change.wallet, symbol: trade.symbol }, async () => (await changeWaitingEntry(change, trade.symbol)) ?? changeInTurn(change));
};
