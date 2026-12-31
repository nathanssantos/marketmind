import type { TimeInterval, MarketType } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { pairMaintenanceLog, tradeExecutions } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { binanceFuturesKlineStreamService, binanceKlineStreamService } from '../binance/binance-kline-stream';
import { isCustomSymbol } from '../custom-symbols/custom-symbol-registry';
import { candleSeriesId } from '../klines/candle-series-key';
import type { ActivePair } from './types';

type AddPair = (symbol: string, interval: string, marketType: MarketType) => void;

const addStreamedPairs = (add: AddPair): void => {
  for (const { symbol, interval } of binanceKlineStreamService.getActiveSubscriptions()) add(symbol, interval, 'SPOT');
  for (const { symbol, interval } of binanceFuturesKlineStreamService.getActiveSubscriptions()) add(symbol, interval, 'FUTURES');
};

const addPairsWithOpenTrades = async (add: AddPair): Promise<void> => {
  const openExecutions = await db.query.tradeExecutions.findMany({
    where: inArray(tradeExecutions.status, ['open', 'pending']),
    columns: { symbol: true, marketType: true },
  });
  const markets = new Map(openExecutions.map(({ symbol, marketType }) => [`${symbol}@${marketType}`, { symbol, marketType: marketType ?? 'FUTURES' }]));

  for (const { symbol, marketType } of markets.values()) {
    if (isCustomSymbol(symbol)) continue;
    const maintainedIntervals = await db.query.pairMaintenanceLog.findMany({
      where: and(eq(pairMaintenanceLog.symbol, symbol), eq(pairMaintenanceLog.marketType, marketType)),
      columns: { interval: true },
    });
    for (const { interval } of maintainedIntervals) add(symbol, interval, marketType);
  }
};

export const getActivePairsWithSubscriptions = async (): Promise<ActivePair[]> => {
  const pairs = new Map<string, ActivePair>();
  const add: AddPair = (symbol, interval, marketType) => {
    if (isCustomSymbol(symbol)) return;
    const pair = { symbol, interval: interval as TimeInterval, marketType };
    const id = candleSeriesId(pair);
    if (!pairs.has(id)) pairs.set(id, pair);
  };

  for (const { symbol, interval, marketType } of await db.query.activeWatchers.findMany()) add(symbol, interval, marketType);

  try {
    addStreamedPairs(add);
  } catch (error) {
    logger.trace({ error: serializeError(error) }, '[KlineMaintenance] Stream services not available (expected during startup)');
  }

  try {
    await addPairsWithOpenTrades(add);
  } catch (error) {
    logger.trace({ error: serializeError(error) }, '[KlineMaintenance] Error fetching open executions for active pairs');
  }

  return [...pairs.values()];
};
