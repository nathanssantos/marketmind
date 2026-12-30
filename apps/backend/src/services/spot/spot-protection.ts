import type { SpotOrder } from 'binance';
import { and, eq, inArray } from 'drizzle-orm';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '../../constants';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { badRequest, conflict } from '../../utils/trpc-errors';
import { BinanceIpBannedError, BinanceNetworkOutageError, guardBinanceCall } from '../binance-api-cache';
import { createBinanceClient } from '../binance-client';
import { isOrderNotFound } from '../binance-errors';
import { ORDER_REQUEST_LIMIT_MS, withinReadLimit, withinTimeLimit } from '../bounded-exchange-call';
import type { ProtectionOrderField } from '../execution-manager';
import { logger, serializeError } from '../logger';
import { notifyProtectionGoneOnce } from '../order-sync-vanished-protection';
import { broadcastStoredExecution, tellTheScreen } from '../stored-execution-broadcast';
import { ENDED_ORDER_STATUSES } from '../trading/ended-order-statuses';
import { isSubmitOutcomeUnknown, SubmitOutcomeUnreadError } from '../trading/submit-outcome-recovery';
import { withWriteLock } from '../write-op-mutex';
import { findOpenSpotTrade } from './apply-spot-fills';
import { settleSpotOrderInTurn } from './settle-spot-order';
import { isSpotOrderIssuedByTheApp, readSpotSymbolRules, sendSpotExitPair, sendSpotOrder, type SpotSymbolRules } from './spot-order-request';
import {
  listWorkingSpotOrders,
  NO_ORDERS_IN_PLACE,
  quantityLeftOf,
  readOpenSpotTrade,
  readSpotOrderRows,
  storeSentSpotOrder,
  updateOpenSpotTrade,
  type SpotMarket,
} from './spot-trade-row';
import { errorOfTheExchange } from '../../utils/binanceErrorHandler';

export type ProtectionLevels = Pick<TradeExecution, 'stopLoss' | 'takeProfit'>;

export interface SpotProtectionChange {
  wallet: Wallet;
  executionId: string;
  levels: Partial<Record<ProtectionOrderField, number | null>>;
}

export const TRADE_CLOSED_MEANWHILE = 'The position closed while its protection was being changed.';
export const NO_FREE_COINS_TO_PROTECT = 'Other sell orders already hold these coins. Cancel them first.';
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
    const reports = 'orderReports' in answer ? (answer.orderReports as Array<typeof answer>) : [answer];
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
  if (linked.length === 0) return readOpenSpotTrade(trade.id);
  if (!(await cancelUntouchedPair(market, linked))) {
    for (const orderId of linked) await cancelAndSettle(market, orderId);
  }
  return (await readOpenSpotTrade(trade.id)) ? updateOpenSpotTrade(trade.id, NO_ORDERS_IN_PLACE) : null;
};

const quantityToProtect = async (market: SpotMarket, trade: TradeExecution, { quantityAsSent }: SpotSymbolRules): Promise<string> => {
  const linked = linkedOrderIdsOf(trade);
  const promised = (await listWorkingSpotOrders(market))
    .filter(({ side, orderId }) => side === 'SELL' && !linked.includes(orderId))
    .reduce((total, order) => total + quantityLeftOf(order), 0);
  return quantityAsSent(Math.max(0, roundToDecimals(parseFloat(trade.quantity) - promised)));
};

const placeInTurn = async (wallet: Wallet, trade: TradeExecution, { stopLoss, takeProfit }: ProtectionLevels): Promise<TradeExecution> => {
  const { id, symbol } = trade;
  if (!hasLevels({ stopLoss, takeProfit })) return updateOpenSpotTrade(id, { stopLoss, takeProfit, ...NO_ORDERS_IN_PLACE });

  const rules = await readSpotSymbolRules(symbol);
  const quantity = await quantityToProtect({ wallet, symbol }, trade, rules);
  if (Number(quantity) === 0) throw badRequest(NO_FREE_COINS_TO_PROTECT);
  const sent = { stopLoss: stopLoss === null ? null : rules.priceAsSent(Number(stopLoss)), takeProfit: takeProfit === null ? null : rules.priceAsSent(Number(takeProfit)) };
  const placed: Record<ProtectionOrderField, string | null> = { stopLoss: null, takeProfit: null };

  if (sent.stopLoss !== null && sent.takeProfit !== null) {
    const pair = await sendSpotExitPair(wallet, { symbol, quantity, stopLoss: sent.stopLoss, takeProfit: sent.takeProfit });
    placed.stopLoss = pair.stopLossOrderId;
    placed.takeProfit = pair.takeProfitOrderId;
  } else {
    const field: ProtectionOrderField = sent.stopLoss === null ? 'takeProfit' : 'stopLoss';
    const order = await sendSpotOrder(wallet, { symbol, side: 'SELL', type: field === 'stopLoss' ? 'STOP_LOSS' : 'TAKE_PROFIT', quantity, stopPrice: sent[field] ?? undefined });
    placed[field] = order.orderId;
  }

  for (const field of FIELDS) {
    const orderId = placed[field];
    if (orderId === null) continue;
    await storeSentSpotOrder(wallet, { orderId, symbol, side: 'SELL', type: field === 'stopLoss' ? 'STOP_LOSS' : 'TAKE_PROFIT', quantity, stopPrice: sent[field] ?? undefined, status: 'NEW', time: Date.now() });
  }
  logger.info({ walletId: wallet.id, executionId: id, symbol, quantity, ...sent }, '[SpotProtection] Stop and target placed');
  return updateOpenSpotTrade(id, { ...NO_ORDERS_IN_PLACE, ...sent, stopLossOrderId: placed.stopLoss, takeProfitOrderId: placed.takeProfit });
};

const cancelSalesTheAppLostTrackOf = async (market: SpotMarket): Promise<number> => {
  const { wallet, symbol } = market;
  const client = createBinanceClient(wallet);
  const open = await withinReadLimit(guardBinanceCall(() => client.getOpenOrders({ symbol })));
  const issued = open.filter((order: SpotOrder) => order.side === 'SELL' && isSpotOrderIssuedByTheApp(order));
  const known = new Set((await readSpotOrderRows(wallet, issued.map(({ orderId }) => String(orderId)))).map(({ orderId }) => orderId));
  const lost = issued.filter(({ orderId }) => !known.has(String(orderId)));
  for (const { orderId } of lost) {
    logger.warn({ walletId: wallet.id, symbol, orderId }, '[SpotProtection] Cancelling a sell order of the app that was never confirmed');
    await guardBinanceCall(() => client.cancelOrder({ symbol, orderId })).catch((error: unknown) => {
      if (!isOrderNotFound(error)) throw error;
    });
  }
  return lost.length;
};

const placeClearingTheWay = async (wallet: Wallet, trade: TradeExecution, levels: ProtectionLevels): Promise<TradeExecution> => {
  try {
    return await placeInTurn(wallet, trade, levels);
  } catch (error) {
    if ((await cancelSalesTheAppLostTrackOf({ wallet, symbol: trade.symbol }).catch(() => 0)) === 0) throw error;
    return placeInTurn(wallet, trade, levels);
  }
};

const isTemporary = (error: unknown): boolean =>
  error instanceof SubmitOutcomeUnreadError || error instanceof BinanceIpBannedError || error instanceof BinanceNetworkOutageError || isSubmitOutcomeUnknown(error);

const tradesAnnouncedWithoutProtection = new Set<string>();

const announceMissingProtection = ({ id, walletId, symbol, side }: TradeExecution, { stopLoss }: ProtectionLevels, reason: string): void => {
  if (tradesAnnouncedWithoutProtection.has(id)) return;
  tradesAnnouncedWithoutProtection.add(id);
  const isStop = stopLoss !== null;
  tellTheScreen(walletId, (socket) => socket.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.ORDER_REJECTED,
    level: RISK_ALERT_LEVELS.CRITICAL,
    positionId: id,
    symbol,
    message: `${symbol} ${side}: the exchange refused the ${isStop ? 'stop loss' : 'take profit'} order. The position no longer has it. Set it again. Reason: ${reason}`,
    translation: { key: isStop ? 'stopRejected' : 'targetRejected', params: { symbol, side, reason } },
    data: { side },
    timestamp: Date.now(),
  }));
};

const passedLevelOf = ({ stopLoss, takeProfit }: ProtectionLevels, price: number): ProtectionOrderField | null => {
  if (stopLoss !== null && price <= Number(stopLoss)) return 'stopLoss';
  if (takeProfit !== null && price >= Number(takeProfit)) return 'takeProfit';
  return null;
};

const sellAtThePassedLevel = async (wallet: Wallet, trade: TradeExecution, wasInPlace: ProtectionLevels): Promise<boolean> => {
  const { id, symbol } = trade;
  const passed = passedLevelOf(wasInPlace, await readSpotPrice(wallet, symbol));
  if (!passed) return false;
  const quantity = await quantityToProtect({ wallet, symbol }, trade, await readSpotSymbolRules(symbol));
  logger.warn({ walletId: wallet.id, executionId: id, symbol, quantity, passed, ...wasInPlace }, '[SpotProtection] The price passed the level while its order was being replaced, selling now');
  const sale = await sendSpotOrder(wallet, { symbol, side: 'SELL', type: 'MARKET', quantity });
  await storeSentSpotOrder(wallet, sale);
  await updateOpenSpotTrade(id, { [ORDER_ID_COLUMN[passed]]: sale.orderId });
  await settleSpotOrderInTurn({ wallet, symbol, orderId: sale.orderId });
  return true;
};

const placeOrWarn = async (wallet: Wallet, trade: TradeExecution, levels: ProtectionLevels, wasInPlace: ProtectionLevels): Promise<void> => {
  try {
    await placeClearingTheWay(wallet, trade, levels);
    tradesAnnouncedWithoutProtection.delete(trade.id);
  } catch (error) {
    const reason = serializeError(error);
    logger.error({ walletId: wallet.id, executionId: trade.id, symbol: trade.symbol, ...levels, error: reason }, '[SpotProtection] Stop and target could not be placed');
    const wasSold = await sellAtThePassedLevel(wallet, trade, wasInPlace).catch((saleError: unknown) => {
      logger.error({ executionId: trade.id, error: serializeError(saleError) }, '[SpotProtection] The sale at the passed level failed');
      return false;
    });
    if (wasSold) return;
    if (!isTemporary(error)) await updateOpenSpotTrade(trade.id, { ...NO_ORDERS_IN_PLACE, stopLoss: null, takeProfit: null });
    announceMissingProtection(trade, levels, reason);
  }
};

const noticeOrdersRemovedElsewhere = async (market: SpotMarket, trade: TradeExecution): Promise<TradeExecution | null> => {
  const { wallet, symbol } = market;
  const rows = await readSpotOrderRows(wallet, linkedOrderIdsOf(trade));
  if (!rows.some(({ status }) => ENDED_ORDER_STATUSES.has(status))) return trade;

  for (const { orderId, status } of rows) {
    if (!ENDED_ORDER_STATUSES.has(status)) await settleSpotOrderInTurn({ wallet, symbol, orderId });
  }
  const current = await readOpenSpotTrade(trade.id);
  if (!current) return null;

  const statusOf = new Map((await readSpotOrderRows(wallet, linkedOrderIdsOf(current))).map(({ orderId, status }) => [orderId, status]));
  const gone = FIELDS.filter((field) => ENDED_ORDER_STATUSES.has(statusOf.get(current[ORDER_ID_COLUMN[field]] ?? '') ?? ''));
  for (const field of gone) {
    const orderId = current[ORDER_ID_COLUMN[field]] ?? '';
    if (statusOf.get(orderId) !== 'FILLED') notifyProtectionGoneOnce({ position: current, field, orderId });
  }
  return updateOpenSpotTrade(current.id, gone.reduce<Partial<TradeExecution>>((columns, field) => ({ ...columns, ...NO_LEG[field] }), {}));
};

const isLegInStep = (level: string | null, orderId: string | null, rows: Order[], quantity: string): boolean => {
  if (level === null) return orderId === null;
  const row = rows.find((candidate) => candidate.orderId === orderId);
  return row !== undefined && Number(row.price) === Number(level) && Number(row.origQty) === Number(quantity);
};

export const keepSpotProtectionInStepInTurn = async (market: SpotMarket): Promise<void> => {
  const { wallet, symbol } = market;
  const found = await findOpenSpotTrade(db, { walletId: wallet.id, symbol });
  const trade = found && (await noticeOrdersRemovedElsewhere(market, found));
  if (!trade) return;

  const rows = await readSpotOrderRows(wallet, linkedOrderIdsOf(trade));
  const quantity = await quantityToProtect(market, trade, await readSpotSymbolRules(symbol));
  const isInStep = isLegInStep(trade.stopLoss, trade.stopLossOrderId, rows, quantity) && isLegInStep(trade.takeProfit, trade.takeProfitOrderId, rows, quantity);
  if (isInStep) return;

  const wasInPlace: ProtectionLevels = {
    stopLoss: rows.find(({ orderId }) => orderId === trade.stopLossOrderId)?.price ?? null,
    takeProfit: rows.find(({ orderId }) => orderId === trade.takeProfitOrderId)?.price ?? null,
  };
  const released = await releaseSpotProtectionInTurn(wallet, trade);
  if (released) await placeOrWarn(wallet, released, released, wasInPlace);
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

  const wasInPlace: ProtectionLevels = {
    stopLoss: trade.stopLossOrderId ? trade.stopLoss : null,
    takeProfit: trade.takeProfitOrderId ? trade.takeProfit : null,
  };
  const released = await releaseSpotProtectionInTurn(wallet, trade);
  if (!released) throw conflict(TRADE_CLOSED_MEANWHILE);
  try {
    const changed = await placeClearingTheWay(wallet, released, wanted);
    tradesAnnouncedWithoutProtection.delete(trade.id);
    return changed;
  } catch (error) {
    if (hasLevels(wasInPlace)) await placeOrWarn(wallet, released, wasInPlace, wasInPlace);
    throw errorOfTheExchange(error);
  }
};

export const changeSpotProtection = async (change: SpotProtectionChange): Promise<TradeExecution> => {
  const [trade] = await db.select({ symbol: tradeExecutions.symbol }).from(tradeExecutions).where(eq(tradeExecutions.id, change.executionId)).limit(1);
  if (!trade) throw conflict(TRADE_CLOSED_MEANWHILE);
  return withWriteLock(change.wallet.id, trade.symbol, async () => (await changeWaitingEntry(change, trade.symbol)) ?? changeInTurn(change));
};
