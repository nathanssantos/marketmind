import type { PendingOrderAction, PendingOrdersCheckResult } from '@marketmind/logger';
import type { MarketType } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, wallets, type TradeExecution } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { formatPrice } from '../../utils/formatters';
import { priceCache } from '../market-data/price-cache';
import { outputPendingOrdersCheckResults } from '../auto-trading/watcher-batch-logger';
import { getWebSocketService } from '../websocket';
import { getCurrentPrice } from './price-service';

interface PendingStep {
  execution: TradeExecution;
  now: Date;
  actions: PendingOrderAction[];
}

type Refusal = 'LIMIT_EXPIRED' | 'INVALID_ORDER';

const entryOf = ({ id: executionId, symbol, side }: TradeExecution): Pick<PendingOrderAction, 'executionId' | 'symbol' | 'side'> => ({ executionId, symbol, side });

const limitPriceOf = ({ limitEntryPrice }: TradeExecution): number | null => (limitEntryPrice ? parseFloat(limitEntryPrice) : null);

const marketTypeOf = ({ marketType }: TradeExecution): MarketType => (marketType === 'FUTURES' ? 'FUTURES' : 'SPOT');

const refusalOf = ({ expiresAt, limitEntryPrice }: TradeExecution, now: Date): Refusal | null => {
  if (expiresAt && expiresAt < now) return 'LIMIT_EXPIRED';
  return limitEntryPrice ? null : 'INVALID_ORDER';
};

const cancelPendingEntry = async ({ execution, refusal, now, actions }: PendingStep & { refusal: Refusal }): Promise<void> => {
  actions.push(refusal === 'LIMIT_EXPIRED'
    ? { ...entryOf(execution), action: 'EXPIRED', limitPrice: limitPriceOf(execution), ...(execution.expiresAt ? { expiresAt: execution.expiresAt } : {}) }
    : { ...entryOf(execution), action: 'INVALID', limitPrice: null, error: 'Missing limit price' });

  await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', exitReason: refusal, closedAt: now, updatedAt: now })
    .where(eq(tradeExecutions.id, execution.id));

  getWebSocketService()?.emitPositionUpdate(execution.walletId, { ...execution, status: 'cancelled', exitReason: refusal });
};

const announceFill = (execution: TradeExecution, currentPrice: number): void => {
  const wsService = getWebSocketService();
  if (!wsService) return;

  const { id: executionId, walletId, symbol, side } = execution;
  const entryPrice = currentPrice.toString();
  wsService.emitTradeNotification(walletId, {
    type: 'LIMIT_FILLED',
    title: 'Limit Order Filled',
    body: `${side === 'LONG' ? 'Long' : 'Short'} ${symbol} @ ${formatPrice(currentPrice)}`,
    urgency: 'normal',
    data: { executionId, symbol, side, entryPrice },
  });
  wsService.emitPositionUpdate(walletId, { ...execution, status: 'open', entryPrice });
};

const fillIfPriceWasReached = async ({ execution, priceMap, now, actions }: PendingStep & { priceMap: Map<string, number> }): Promise<void> => {
  const { entryOrderType, limitEntryPrice, symbol, side } = execution;
  if (entryOrderType === 'STOP_MARKET' || entryOrderType === 'TAKE_PROFIT_MARKET' || !limitEntryPrice) return;

  const marketType = marketTypeOf(execution);
  const currentPrice = priceMap.get(`${symbol}-${marketType}`) ?? await getCurrentPrice(symbol, marketType);
  const limitPrice = parseFloat(limitEntryPrice);
  const isReached = side === 'LONG' ? currentPrice <= limitPrice : currentPrice >= limitPrice;
  actions.push({ ...entryOf(execution), action: isReached ? 'FILLED' : 'PENDING', limitPrice, currentPrice });
  if (!isReached) return;

  await db
    .update(tradeExecutions)
    .set({ status: 'open', entryPrice: currentPrice.toString(), openedAt: now, updatedAt: now })
    .where(eq(tradeExecutions.id, execution.id));

  announceFill(execution, currentPrice);
};

export const checkPendingOrders = async (): Promise<void> => {
  const pendingExecutions = await db
    .select()
    .from(tradeExecutions)
    .where(eq(tradeExecutions.status, 'pending'));

  if (pendingExecutions.length === 0) return;

  const pendingWalletIds = [...new Set(pendingExecutions.map(e => e.walletId))];
  const paperWallets = await db
    .select({ id: wallets.id })
    .from(wallets)
    .where(and(inArray(wallets.id, pendingWalletIds), eq(wallets.walletType, 'paper')));
  const paperWalletIds = new Set(paperWallets.map(w => w.id));

  const startTime = new Date();
  const actions: PendingOrderAction[] = [];
  const now = new Date();

  const symbolsToFetch = pendingExecutions
    .filter(e => paperWalletIds.has(e.walletId) && e.limitEntryPrice && (!e.expiresAt || e.expiresAt >= now))
    .map(e => ({
      symbol: e.symbol,
      marketType: marketTypeOf(e),
    }));

  const uniqueSymbols = Array.from(
    new Map(symbolsToFetch.map(s => [`${s.symbol}-${s.marketType}`, s])).values()
  );

  const priceMap = uniqueSymbols.length > 0
    ? await priceCache.batchFetch(uniqueSymbols)
    : new Map<string, number>();

  for (const execution of pendingExecutions) {
    const isPaper = paperWalletIds.has(execution.walletId);
    if (execution.entryOrderId && isPaper) continue;

    try {
      const refusal = refusalOf(execution, now);
      if (refusal) await cancelPendingEntry({ execution, refusal, now, actions });
      else if (isPaper) await fillIfPriceWasReached({ execution, priceMap, now, actions });
    } catch (error) {
      actions.push({
        ...entryOf(execution),
        action: 'ERROR',
        limitPrice: limitPriceOf(execution),
        error: serializeError(error),
      });
    }
  }

  const countOf = (action: PendingOrderAction['action']): number => actions.filter((taken) => taken.action === action).length;
  const result: PendingOrdersCheckResult = {
    startTime,
    endTime: new Date(),
    totalChecked: pendingExecutions.length,
    expiredCount: countOf('EXPIRED'),
    invalidCount: countOf('INVALID'),
    filledCount: countOf('FILLED'),
    pendingCount: countOf('PENDING'),
    errorCount: countOf('ERROR'),
    actions,
  };

  outputPendingOrdersCheckResults(result);
};
