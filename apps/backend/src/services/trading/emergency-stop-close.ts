import type { EmergencyStopProblem, FuturesPosition, PositionSide } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { formatNumberForBinance, formatQuantityForBinance, roundToDecimals } from '../../utils/formatters';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { isReduceOnlyRejected } from '../binance/binance-errors';
import { getPosition } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { createMarketClient, type OrderResult } from '../market-client-factory';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { closeTradesOfGonePosition } from '../position-sync/position-already-closed';
import { closeExecutionAndBroadcast } from '../wallets/wallet-broadcast';
import { cancelEveryOrderOf, type ExchangeAccount } from './emergency-stop-orders';
import { continueWhenRecordsFail } from './emergency-stop-records';
import { recordExitOrder } from './exit-order-record';
import { bookEntriesAtClosedQuantity } from './position-to-close';
import { isSymbolFlatOnExchange, readFinalExecutedQuantity } from './reverse-live-position';
import { isSubmitOutcomeUnknown } from './submit-outcome-recovery';

const MAX_CLOSE_ORDERS = 2;

export interface SymbolStop {
  state: CloseOutcome['state'];
  problems: EmergencyStopProblem[];
}

interface CloseFill {
  order: OrderResult;
  executed: number;
  price: number;
}

type CloseOutcome =
  | { state: 'CLOSED'; fills: CloseFill[] }
  | { state: 'GONE' }
  | { state: 'NOT_CLOSED'; problem: EmergencyStopProblem };

const sumOf = (values: number[]): number => roundToDecimals(values.reduce((sum, value) => sum + value, 0));

const sideOf = ({ positionAmt }: FuturesPosition): PositionSide => (parseFloat(positionAmt) > 0 ? 'LONG' : 'SHORT');

const readOpenTrades = (walletId: string, symbol: string): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.status, 'open'),
      eq(tradeExecutions.marketType, 'FUTURES'),
    ));

const withFinalFill = async ({ client }: ExchangeAccount, order: OrderResult): Promise<OrderResult> => {
  if (parseFloat(order.avgPrice ?? '0') > 0) return order;
  const { symbol, orderId } = order;
  try {
    const { status, avgPrice, executedQty } = await guardBinanceCall(() => client.getOrder({ symbol, orderId: Number(orderId) }));
    return { ...order, status, avgPrice: String(avgPrice), executedQty: String(executedQty) };
  } catch (error) {
    logger.warn({ symbol, orderId, error: serializeError(error) }, '[EmergencyStop] The price of the close order could not be read');
    return order;
  }
};

const closeOnExchange = async (account: ExchangeAccount, position: FuturesPosition): Promise<CloseOutcome> => {
  const { wallet, client } = account;
  const { symbol } = position;
  const symbolFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
  const stepSize = symbolFilters.get(symbol)?.stepSize?.toString();
  const closingSide = sideOf(position) === 'LONG' ? 'SELL' : 'BUY';
  const notConfirmed: CloseOutcome = { state: 'NOT_CLOSED', problem: { code: 'closeNotConfirmed', params: { symbol } } };

  const fills: CloseFill[] = [];
  let quantityLeft = Math.abs(parseFloat(position.positionAmt));

  for (let sent = 1; sent <= MAX_CLOSE_ORDERS; sent += 1) {
    const quantity = parseFloat(formatQuantityForBinance(quantityLeft, stepSize));
    let order: OrderResult;
    try {
      order = await createMarketClient(wallet, 'FUTURES').createOrder({ symbol, side: closingSide, type: 'MARKET', quantity, reduceOnly: true });
    } catch (error) {
      logger.error({ walletId: wallet.id, symbol, quantity, error: serializeError(error) }, '[EmergencyStop] Close order failed');
      if (isReduceOnlyRejected(error) && (await isSymbolFlatOnExchange(client, symbol).catch(() => false))) return { state: 'GONE' };
      if (isSubmitOutcomeUnknown(error)) return notConfirmed;
      if (fills.length === 0) return { state: 'NOT_CLOSED', problem: { code: 'positionNotClosed', params: { symbol, reason: serializeError(error) } } };
      break;
    }

    const executed = await readFinalExecutedQuantity({ client, symbol, order: { ...order, executedQty: order.executedQty ?? '0' } });
    if (executed === null) return notConfirmed;
    if (executed > 0) {
      const finalOrder = await withFinalFill(account, order);
      fills.push({ order: finalOrder, executed, price: parseFloat(finalOrder.avgPrice ?? '0') });
      await continueWhenRecordsFail({ walletId: wallet.id, step: 'record the close order', run: () => recordExitOrder({ wallet, marketType: 'FUTURES', order: finalOrder }) });
    }

    quantityLeft = roundToDecimals(quantityLeft - executed);
    if (quantityLeft > 0) continue;
    if (await isSymbolFlatOnExchange(client, symbol)) return { state: 'CLOSED', fills };
    const stillHeld = await getPosition(client, symbol);
    if (!stillHeld) return { state: 'CLOSED', fills };
    if (sideOf(stillHeld) !== sideOf(position)) return notConfirmed;
    quantityLeft = Math.abs(parseFloat(stillHeld.positionAmt));
  }

  const executed = sumOf(fills.map((fill) => fill.executed));
  return {
    state: 'NOT_CLOSED',
    problem: {
      code: 'positionPartlyClosed',
      params: { symbol, executed: formatNumberForBinance(executed), quantity: formatNumberForBinance(sumOf([executed, quantityLeft])) },
    },
  };
};

interface ClosedTrades {
  signal: AbortSignal;
  account: ExchangeAccount;
  position: FuturesPosition;
  tradesBeforeTheClose: TradeExecution[];
  fills: CloseFill[];
}

const bookClosedTrades = async ({ account: { wallet }, position, tradesBeforeTheClose, fills, signal }: ClosedTrades): Promise<void> => {
  const lastFill = fills.at(-1);
  if (!lastFill || fills.some(({ price }) => !(price > 0))) return;

  const { symbol } = position;
  const side = sideOf(position);
  const quantityOf = (trades: TradeExecution[]): number => sumOf(trades.filter((trade) => trade.side === side).map((trade) => parseFloat(trade.quantity)));
  const trades = (await readOpenTrades(wallet.id, symbol)).filter((trade) => trade.side === side);
  const executed = sumOf(fills.map((fill) => fill.executed));
  const bookedByTheUserStream = Math.max(0, quantityOf(tradesBeforeTheClose) - quantityOf(trades));
  const closedQuantity = roundToDecimals(executed - bookedByTheUserStream);
  if (closedQuantity <= 0) return;

  const exitPrice = fills.reduce((sum, fill) => sum + fill.price * fill.executed, 0) / executed;
  const storedEntries = trades.map(({ entryPrice, quantity }) => ({ entryPrice: parseFloat(entryPrice), quantity: parseFloat(quantity) }));
  const bookedEntries = bookEntriesAtClosedQuantity({ symbol, entries: storedEntries, closedQuantity, exchangeEntryPrice: position.entryPrice });

  for (const [index, trade] of trades.entries()) {
    signal.throwIfAborted();
    const stored = storedEntries[index]!;
    const { entryPrice, quantity } = bookedEntries[index] ?? stored;
    const { netPnl, pnlPercent, totalFees } = calculatePnl({ entryPrice, exitPrice, quantity, side, marketType: 'FUTURES', leverage: trade.leverage ?? 1, accumulatedFunding: parseFloat(trade.accumulatedFunding ?? '0') });
    await closeExecutionAndBroadcast(trade, {
      exitPrice,
      exitOrderId: lastFill.order.orderId,
      exitReason: 'EMERGENCY_STOP',
      exitSource: 'MANUAL',
      pnl: netPnl + parseFloat(trade.partialClosePnl ?? '0'),
      pnlPercent,
      fees: totalFees,
      ...(quantity !== stored.quantity ? { quantity } : {}),
      ...(entryPrice !== stored.entryPrice ? { entryPrice } : {}),
    }, { exchangeReportsBalance: true });
  }
};

const closeTradesLeftOpen = async ({ wallet, client }: ExchangeAccount, symbol: string): Promise<EmergencyStopProblem[]> => {
  const notFound: EmergencyStopProblem[] = [{ code: 'exitPriceNotFound', params: { symbol } }];
  const readTradesLeft = () => continueWhenRecordsFail({ walletId: wallet.id, step: 'read the trades of a closed position', run: () => readOpenTrades(wallet.id, symbol) });
  const tradesLeft = await readTradesLeft();
  if (tradesLeft === null) return notFound;
  if (tradesLeft.length === 0) return [];
  await continueWhenRecordsFail({ walletId: wallet.id, step: 'close the trades of a closed position', run: (signal) => closeTradesOfGonePosition({ wallet, client, symbol, signal }) });
  return (await readTradesLeft())?.length === 0 ? [] : notFound;
};

export const stopSymbol = async (account: ExchangeAccount, symbol: string): Promise<SymbolStop> => {
  const { wallet, client } = account;
  let position: FuturesPosition | null;
  try {
    position = await getPosition(client, symbol);
  } catch (error) {
    return { state: 'NOT_CLOSED', problems: [{ code: 'positionNotClosed', params: { symbol, reason: serializeError(error) } }] };
  }

  const tradesBeforeTheClose = await continueWhenRecordsFail({ walletId: wallet.id, step: 'read the trades before the close', run: () => readOpenTrades(wallet.id, symbol) });
  const outcome: CloseOutcome = position ? await closeOnExchange(account, position) : { state: 'GONE' };
  if (outcome.state === 'NOT_CLOSED') return { state: 'NOT_CLOSED', problems: [outcome.problem] };

  const cancelProblems = await cancelEveryOrderOf(client, symbol);
  if (position && tradesBeforeTheClose && outcome.state === 'CLOSED') {
    const { fills } = outcome;
    await continueWhenRecordsFail({ walletId: wallet.id, step: 'book the closed trades', run: (signal) => bookClosedTrades({ account, position, tradesBeforeTheClose, fills, signal }) });
  }
  const tradeProblems = await closeTradesLeftOpen(account, symbol);
  return { state: outcome.state, problems: [...cancelProblems, ...tradeProblems] };
};
