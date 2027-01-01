import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { isPositive } from '../../utils/is-positive';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { isOrderNotFound } from '../binance/binance-errors';
import { getOpenAlgoOrders } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { isChangeLeftToTheStream } from '../order-sync/order-sync-stream-grace';
import { resolveOrphanedExecutionExit, type OrphanedExecutionExit } from '../executions/orphaned-execution-exit';
import { shareExitFill } from '../user-stream/exit-fill-shares';

export const QUANTITY_TOLERANCE = 0.00001;

export interface OpenEntriesOnSide {
  walletId: string;
  client: USDMClient;
  symbol: string;
  side: PositionSide;
  entries: TradeExecution[];
  position: FuturesPosition;
  isExplainedByAPendingEntry: () => Promise<boolean>;
}

export interface UsedUpEntry {
  entry: TradeExecution;
  exit: OrphanedExecutionExit;
}

export interface ResizedEntry {
  entry: TradeExecution;
  quantity: number;
  entryPrice: number;
  quantityWithoutResult: number;
}

export interface EntriesCorrection {
  usedUp: UsedUpEntry[];
  resized: ResizedEntry | null;
}

export const sideOfPosition = ({ positionSide, positionAmt }: Pick<FuturesPosition, 'positionSide' | 'positionAmt'>): PositionSide => {
  if (positionSide === 'LONG' || positionSide === 'SHORT') return positionSide;
  return parseFloat(positionAmt) < 0 ? 'SHORT' : 'LONG';
};

export const changedMomentsAgo = ({ updateTime }: Pick<FuturesPosition, 'updateTime'>): boolean =>
  isChangeLeftToTheStream(updateTime ?? 0);

const openedFirst = (first: TradeExecution, second: TradeExecution): number =>
  first.openedAt.getTime() - second.openedAt.getTime()
  || first.createdAt.getTime() - second.createdAt.getTime()
  || (first.id < second.id ? -1 : 1);

const sumOfQuantities = (entries: readonly TradeExecution[]): number =>
  entries.reduce((total, entry) => total + parseFloat(entry.quantity), 0);

const unlessNotFound = (error: unknown): null => {
  if (isOrderNotFound(error)) return null;
  throw error;
};

const findOrderPlacedByAlgoOrder = async (client: USDMClient, algoId: string): Promise<string | null> => {
  const algoOrder = await guardBinanceCall(() => client.getAlgoOrder({ algoId: Number(algoId) })).catch(unlessNotFound);
  return algoOrder?.actualOrderId ? String(algoOrder.actualOrderId) : null;
};

const hasFilled = async (client: USDMClient, symbol: string, orderId: string): Promise<boolean> => {
  const order = await guardBinanceCall(() => client.getOrder({ symbol, orderId: Number(orderId) })).catch(unlessNotFound);
  return parseFloat(String(order?.executedQty ?? 0)) > 0;
};

const findFilledExitOrder = async (client: USDMClient, entry: TradeExecution, openAlgoIds: ReadonlySet<string>): Promise<string | null> => {
  for (const algoId of [entry.stopLossAlgoId, entry.takeProfitAlgoId]) {
    if (!algoId || openAlgoIds.has(algoId)) continue;
    const orderId = await findOrderPlacedByAlgoOrder(client, algoId);
    if (orderId && (await hasFilled(client, entry.symbol, orderId))) return orderId;
  }
  for (const orderId of [entry.stopLossOrderId, entry.takeProfitOrderId]) {
    if (orderId && (await hasFilled(client, entry.symbol, orderId))) return orderId;
  }
  return null;
};

const planReduction = async ({ client, symbol, entries, position }: OpenEntriesOnSide, missingQuantity: number): Promise<EntriesCorrection | null> => {
  const openAlgoIds = new Set((await getOpenAlgoOrders(client, symbol)).map(({ algoId }) => algoId));
  const filledExitOrderByEntry = new Map<string, string>();
  for (const entry of entries) {
    const exitOrderId = await findFilledExitOrder(client, entry, openAlgoIds);
    if (exitOrderId) filledExitOrderByEntry.set(entry.id, exitOrderId);
  }

  const [execution, ...otherEntriesOnSide] = [
    ...entries.filter(({ id }) => filledExitOrderByEntry.has(id)),
    ...entries.filter(({ id }) => !filledExitOrderByEntry.has(id)),
  ];
  if (!execution) return null;

  const shares = shareExitFill({
    execution,
    otherEntriesOnSide,
    filledQuantity: missingQuantity,
    closesTheWholeEntry: false,
    position: { positionAmt: parseFloat(position.positionAmt), entryPrice: parseFloat(position.entryPrice), isExactlyAtTheFill: false },
  });

  const usedUp: UsedUpEntry[] = [];
  let resized: ResizedEntry | null = null;
  for (const { execution: entry, closedQuantity, quantityLeft } of shares) {
    if (quantityLeft > 0) {
      resized = { entry, quantity: quantityLeft, entryPrice: parseFloat(entry.entryPrice), quantityWithoutResult: closedQuantity };
      continue;
    }
    const exitOrderId = filledExitOrderByEntry.get(entry.id) ?? entry.exitOrderId;
    usedUp.push({ entry, exit: await resolveOrphanedExecutionExit(client, { ...entry, exitOrderId }) });
  }
  return { usedUp, resized };
};

const planIncrease = ({ walletId, symbol, side, entries, position }: OpenEntriesOnSide, extraQuantity: number): EntriesCorrection | null => {
  const [oldest, ...others] = entries;
  if (!oldest) return null;

  const quantity = roundToDecimals(parseFloat(oldest.quantity) + extraQuantity);
  const costOnExchange = Math.abs(parseFloat(position.positionAmt)) * parseFloat(position.entryPrice);
  const costOfOthers = others.reduce((total, entry) => total + parseFloat(entry.quantity) * parseFloat(entry.entryPrice), 0);
  const entryPrice = roundToDecimals((costOnExchange - costOfOthers) / quantity);

  if (!isPositive(entryPrice)) {
    logger.warn(
      { walletId, symbol, side, executionId: oldest.id, extraQuantity, entryPrice },
      '[PositionSync] Exchange holds more than the open entries, but no valid entry price explains it — nothing changed',
    );
    return null;
  }
  return { usedUp: [], resized: { entry: oldest, quantity, entryPrice, quantityWithoutResult: 0 } };
};

export const planEntriesCorrection = async (request: OpenEntriesOnSide): Promise<EntriesCorrection | null> => {
  const { walletId, symbol, side, position } = request;
  const entries = [...request.entries].sort(openedFirst);
  const difference = roundToDecimals(Math.abs(parseFloat(position.positionAmt)) - sumOfQuantities(entries));
  if (Math.abs(difference) <= QUANTITY_TOLERANCE) return null;

  if (changedMomentsAgo(position)) {
    logger.info({ walletId, symbol, side, difference }, '[PositionSync] Position changed moments ago — difference left to the user stream');
    return null;
  }

  try {
    if (difference < 0) return await planReduction({ ...request, entries }, -difference);
    return (await request.isExplainedByAPendingEntry()) ? null : planIncrease({ ...request, entries }, difference);
  } catch (error) {
    logger.warn({ walletId, symbol, side, difference, error: serializeError(error) }, '[PositionSync] Open entries do not add up to the position, and the exchange could not be read — nothing changed');
    return null;
  }
};

const holdsTheRowsAsRead = (rows: readonly TradeExecution[], asRead: readonly TradeExecution[]): boolean =>
  rows.length === asRead.length
  && asRead.every((entry) => rows.some((row) => row.id === entry.id && row.quantity === entry.quantity && row.entryPrice === entry.entryPrice));

interface WrittenCorrection {
  written: boolean;
  closed: UsedUpEntry[];
  resizedRow: TradeExecution | null;
}

export const writeEntriesCorrection = async ({ walletId, symbol, side, entries, correction, closingColumns }: {
  walletId: string;
  symbol: string;
  side: PositionSide;
  entries: readonly TradeExecution[];
  correction: EntriesCorrection;
  closingColumns: (usedUp: UsedUpEntry) => Partial<typeof tradeExecutions.$inferInsert>;
}): Promise<WrittenCorrection> =>
  db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.side, side),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES'),
        ),
      )
      .orderBy(asc(tradeExecutions.id))
      .for('update');
    if (!holdsTheRowsAsRead(rows, entries)) return { written: false, closed: [], resizedRow: null };

    for (const usedUp of correction.usedUp) {
      await tx.update(tradeExecutions).set(closingColumns(usedUp)).where(eq(tradeExecutions.id, usedUp.entry.id));
    }
    const closed = correction.usedUp.map(({ entry, exit }) => ({ entry: rows.find(({ id }) => id === entry.id) ?? entry, exit }));

    if (!correction.resized) return { written: true, closed, resizedRow: null };
    const { entry, quantity, entryPrice } = correction.resized;
    const [resizedRow] = await tx
      .update(tradeExecutions)
      .set({ quantity: quantity.toString(), entryPrice: entryPrice.toString(), updatedAt: new Date() })
      .where(eq(tradeExecutions.id, entry.id))
      .returning();
    return { written: true, closed, resizedRow: resizedRow ?? null };
  });
