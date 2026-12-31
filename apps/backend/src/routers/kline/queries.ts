import type { TimeInterval, MarketType } from '@marketmind/types';
import { and, count, desc, gte, lte } from 'drizzle-orm';
import { z } from 'zod';
import { CHART_INITIAL_KLINES, TIME_MS } from '../../constants';
import { db } from '../../db';
import { klines } from '../../db/schema';
import { logger } from '../../logging/logger';
import { aggregateYearlyKlines } from '../../services/binance/binance-historical';
import { isCustomSymbol } from '../../services/custom-symbols/custom-symbol-registry';
import { getKlineMaintenance } from '../../services/kline-maintenance';
import { candleSeriesId, type CandleSeriesKey } from '../../services/klines/candle-series-key';
import { prefetchKlines } from '../../services/klines/kline-prefetch';
import { inSeries } from '../../services/klines/stored-klines';
import { demoOrProtectedProcedure, protectedProcedure } from '../../trpc';
import { KeyedCache } from '../../utils/cache';
import { klineSeriesSchema, marketTypeSchema } from './shared';
import { searchCryptoSymbols, searchStocks } from './symbol-search';

const MAX_LISTED_KLINES = 50_000;
const MAX_SEARCH_LENGTH = 20;
const MONTHS_PER_YEAR = 12;
const CORRUPTION_CHECK_MINUTES = 2;

const recentCorruptionChecks = new KeyedCache<boolean>(CORRUPTION_CHECK_MINUTES * TIME_MS.MINUTE);

const triggerCorruptionCheck = ({ symbol, interval, marketType }: CandleSeriesKey & { interval: TimeInterval }): void => {
  const key = candleSeriesId({ symbol, interval, marketType });
  if (isCustomSymbol(symbol) || recentCorruptionChecks.has(key)) return;

  recentCorruptionChecks.set(key, true);
  getKlineMaintenance().forceCheckSymbol(symbol, interval, marketType).catch((error: unknown) => {
    logger.error({ symbol, interval, marketType, error }, 'Error in corruption check');
  });
};

const storedMarketTypeOf = (symbol: string, marketType: MarketType): MarketType =>
  isCustomSymbol(symbol) ? 'SPOT' : marketType;

export const queryProcedures = {
  list: demoOrProtectedProcedure
    .input(
      klineSeriesSchema.extend({
        startTime: z.coerce.date().optional(),
        endTime: z.coerce.date().optional(),
        limit: z.number().min(1).max(MAX_LISTED_KLINES).default(CHART_INITIAL_KLINES),
      })
    )
    .query(async ({ input: { symbol, interval, startTime, endTime, limit, ...input } }) => {
      const marketType = storedMarketTypeOf(symbol, input.marketType);

      if (interval === '1y') {
        await prefetchKlines({ symbol, interval: '1M', targetCount: limit * MONTHS_PER_YEAR, marketType });
        const yearlyKlines = await aggregateYearlyKlines(symbol, marketType, limit);
        logger.trace({ symbol, interval, marketType, count: yearlyKlines.length }, 'Yearly klines aggregated from monthly data');
        return yearlyKlines;
      }

      await prefetchKlines({ symbol, interval, targetCount: limit, marketType, endTime: endTime?.getTime() });

      const series = { symbol, interval, marketType };
      const result = await db.query.klines.findMany({
        where: and(
          ...inSeries(series),
          startTime && gte(klines.openTime, startTime),
          endTime && lte(klines.openTime, endTime),
        ),
        orderBy: [desc(klines.openTime)],
        limit,
      });
      result.sort((a, b) => a.openTime.getTime() - b.openTime.getTime());

      triggerCorruptionCheck(series);
      return result;
    }),

  latest: demoOrProtectedProcedure
    .input(klineSeriesSchema)
    .query(({ input: { symbol, interval, marketType } }) =>
      db.query.klines.findFirst({
        where: and(...inSeries({ symbol, interval, marketType: storedMarketTypeOf(symbol, marketType) })),
        orderBy: [desc(klines.openTime)],
      })),

  count: protectedProcedure
    .input(klineSeriesSchema)
    .query(async ({ input }) => {
      const [stored] = await db.select({ total: count() }).from(klines).where(and(...inSeries(input)));
      return { count: stored?.total ?? 0 };
    }),

  searchSymbols: demoOrProtectedProcedure
    .input(
      z.object({
        query: z.string().min(1).max(MAX_SEARCH_LENGTH),
        marketType: marketTypeSchema,
        assetClass: z.enum(['CRYPTO', 'STOCKS']).default('CRYPTO'),
      })
    )
    .query(({ input: { query, marketType, assetClass } }) =>
      assetClass === 'STOCKS' ? searchStocks(query) : searchCryptoSymbols(query, marketType)),
};
