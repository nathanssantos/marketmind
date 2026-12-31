import type { FuturesPosition } from '@marketmind/types';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type NewTradeExecution, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { roundToDecimals } from '../../utils/formatters';
import { getWebSocketService } from '../websocket';
import type { SyncResult } from './position-sync-helpers';
import { changedMomentsAgo } from './position-sync-open-entries';

const QUANTITY_TOLERANCE = 0.00001;
const PRICE_TOLERANCE = 0.01;

interface EntryOnTheExchange {
  entry: TradeExecution;
  position: FuturesPosition;
  result: SyncResult;
}

interface Difference {
  field: 'Quantity' | 'Entry Price' | 'Leverage';
  oldValue: number;
  newValue: number;
}

export const scheduleResizeAfterSizeChange = async (resizedRow: TradeExecution, oldQuantity: number): Promise<void> => {
  const { id, walletId, symbol, quantity, stopLoss, takeProfit } = resizedRow;
  if (!stopLoss && !takeProfit) return;
  const { binanceFuturesUserStreamService } = await import('../binance/binance-futures-user-stream');
  binanceFuturesUserStreamService.scheduleProtectionResize(id, walletId, symbol, { sizeIncreased: parseFloat(quantity) > oldQuantity });
};

const hasLiquidationPriceMoved = (stored: string | null, reported: string): boolean => {
  const reportedPrice = parseFloat(reported);
  if (!Number.isFinite(reportedPrice)) return false;
  return roundToDecimals(reportedPrice) !== roundToDecimals(parseFloat(stored ?? '0'));
};

const sameLiquidationPriceAs = ({ liquidationPrice }: TradeExecution) =>
  liquidationPrice === null ? isNull(tradeExecutions.liquidationPrice) : eq(tradeExecutions.liquidationPrice, liquidationPrice);

const correctExecutionAsRead = async (
  executionAsRead: TradeExecution,
  correction: Partial<NewTradeExecution>,
): Promise<TradeExecution | null> => {
  const [corrected] = await db
    .update(tradeExecutions)
    .set(correction)
    .where(
      and(
        eq(tradeExecutions.id, executionAsRead.id),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.quantity, executionAsRead.quantity),
        eq(tradeExecutions.entryPrice, executionAsRead.entryPrice),
        executionAsRead.leverage === null
          ? isNull(tradeExecutions.leverage)
          : eq(tradeExecutions.leverage, executionAsRead.leverage),
        sameLiquidationPriceAs(executionAsRead),
      ),
    )
    .returning();

  return corrected ?? null;
};

export const refreshStoredLiquidationPrice = async (
  executionAsRead: TradeExecution,
  exchangeLiquidationPrice: string,
): Promise<TradeExecution | null> => {
  const [refreshed] = await db
    .update(tradeExecutions)
    .set({ liquidationPrice: exchangeLiquidationPrice, updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.id, executionAsRead.id),
        eq(tradeExecutions.status, 'open'),
        sameLiquidationPriceAs(executionAsRead),
      ),
    )
    .returning();

  if (!refreshed) return null;

  getWebSocketService()?.emitPositionUpdate(executionAsRead.walletId, refreshed);
  return refreshed;
};

const refreshMovedLiquidationPrice = async (entry: TradeExecution, { liquidationPrice }: FuturesPosition): Promise<void> => {
  if (hasLiquidationPriceMoved(entry.liquidationPrice, liquidationPrice)) await refreshStoredLiquidationPrice(entry, liquidationPrice);
};

const leverageDifference = ({ leverage }: TradeExecution, position: FuturesPosition): Difference[] => {
  const difference = { field: 'Leverage', oldValue: leverage ?? 1, newValue: position.leverage || 1 } as const;
  return difference.oldValue === difference.newValue ? [] : [difference];
};

const reportDifferences = ({ entry, result }: EntryOnTheExchange, differences: readonly Difference[]): void => {
  const { id: executionId, walletId, symbol } = entry;
  if (!result.changes.updatedPositions.includes(executionId)) result.changes.updatedPositions.push(executionId);
  result.detailedUpdated?.push(...differences.map((difference) => ({ walletId, executionId, symbol, ...difference })));
};

export const refreshLeverageAndLiquidation = async (request: EntryOnTheExchange): Promise<void> => {
  const { entry, position } = request;
  const [difference] = leverageDifference(entry, position);
  if (!difference) {
    await refreshMovedLiquidationPrice(entry, position);
    return;
  }

  const corrected = await correctExecutionAsRead(entry, { leverage: difference.newValue, liquidationPrice: position.liquidationPrice, updatedAt: new Date() });
  if (!corrected) return;
  reportDifferences(request, [difference]);
  getWebSocketService()?.emitPositionUpdate(entry.walletId, corrected);
};

const sizeAndPriceDifferences = async (
  { entry, position }: EntryOnTheExchange,
  isExplainedByAPendingEntry: () => Promise<boolean>,
): Promise<Difference[]> => {
  const quantity = { field: 'Quantity', oldValue: parseFloat(entry.quantity), newValue: Math.abs(parseFloat(position.positionAmt)) } as const;
  const price = { field: 'Entry Price', oldValue: parseFloat(entry.entryPrice), newValue: parseFloat(position.entryPrice) } as const;
  const quantityDiffers = Math.abs(quantity.oldValue - quantity.newValue) > QUANTITY_TOLERANCE;
  const priceDiffers = Math.abs(price.oldValue - price.newValue) > PRICE_TOLERANCE;

  const isLeftToTheStream = changedMomentsAgo(position)
    || (quantityDiffers && quantity.newValue > quantity.oldValue && (await isExplainedByAPendingEntry()));
  if (isLeftToTheStream) return [];
  return [...(quantityDiffers ? [quantity] : []), ...(priceDiffers ? [price] : [])];
};

export const correctOnlyEntry = async (
  request: EntryOnTheExchange & { isExplainedByAPendingEntry: () => Promise<boolean> },
): Promise<'CHECKED' | 'CHANGED_MEANWHILE'> => {
  const { entry, position, isExplainedByAPendingEntry } = request;
  const { liquidationPrice } = position;
  const differences = [
    ...await sizeAndPriceDifferences(request, isExplainedByAPendingEntry),
    ...leverageDifference(entry, position),
  ];
  const isLiquidationPriceMissing = !entry.liquidationPrice && Boolean(liquidationPrice);

  if (differences.length === 0 && !isLiquidationPriceMissing) {
    await refreshMovedLiquidationPrice(entry, position);
    return 'CHECKED';
  }

  const newValueOf = (field: Difference['field']): number | undefined => differences.find((difference) => difference.field === field)?.newValue;
  const corrected = await correctExecutionAsRead(entry, {
    liquidationPrice,
    quantity: newValueOf('Quantity')?.toString(),
    entryPrice: newValueOf('Entry Price')?.toString(),
    leverage: newValueOf('Leverage'),
    updatedAt: new Date(),
  });
  if (!corrected) {
    logger.info(
      { walletId: entry.walletId, executionId: entry.id, symbol: entry.symbol },
      '[PositionSync] Execution changed since the snapshot — correction skipped',
    );
    return 'CHANGED_MEANWHILE';
  }

  reportDifferences(request, differences);
  getWebSocketService()?.emitPositionUpdate(entry.walletId, corrected);
  if (newValueOf('Quantity') !== undefined) await scheduleResizeAfterSizeChange(corrected, parseFloat(entry.quantity));
  return 'CHECKED';
};
