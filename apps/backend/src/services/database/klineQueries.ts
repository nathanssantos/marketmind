import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '../../db';
import { klines } from '../../db/schema';
import type { Interval, MarketType } from '@marketmind/types';
import { INTERVAL_MS, TIME_MS } from '@marketmind/types';

export type KlineRecord = typeof klines.$inferSelect;

export interface KlineQueryParams {
  symbol: string;
  interval: Interval;
  marketType: MarketType;
  startTime?: Date;
  endTime?: Date;
  limit?: number;
}

export interface KlineGap {
  start: Date;
  end: Date;
  expectedCount: number;
}

export interface KlineRange {
  earliest: Date;
  latest: Date;
  count: number;
}

const GAP_TOLERANCE_IN_INTERVALS = 1.5;

export const klineQueries = {
  async findMany(params: KlineQueryParams): Promise<KlineRecord[]> {
    const { symbol, interval, marketType, startTime, endTime, limit } = params;

    const conditions = [
      eq(klines.symbol, symbol),
      eq(klines.interval, interval),
      eq(klines.marketType, marketType),
    ];

    if (startTime) conditions.push(gte(klines.openTime, startTime));
    if (endTime) conditions.push(lte(klines.openTime, endTime));

    let query = db
      .select()
      .from(klines)
      .where(and(...conditions))
      .orderBy(asc(klines.openTime));

    if (limit) query = query.limit(limit) as typeof query;

    return query;
  },

  async findLatest(
    symbol: string,
    interval: Interval,
    marketType: MarketType
  ): Promise<KlineRecord | null> {
    const [result] = await db
      .select()
      .from(klines)
      .where(
        and(
          eq(klines.symbol, symbol),
          eq(klines.interval, interval),
          eq(klines.marketType, marketType)
        )
      )
      .orderBy(desc(klines.openTime))
      .limit(1);

    return result ?? null;
  },

  async findEarliest(
    symbol: string,
    interval: Interval,
    marketType: MarketType
  ): Promise<KlineRecord | null> {
    const [result] = await db
      .select()
      .from(klines)
      .where(
        and(
          eq(klines.symbol, symbol),
          eq(klines.interval, interval),
          eq(klines.marketType, marketType)
        )
      )
      .orderBy(asc(klines.openTime))
      .limit(1);

    return result ?? null;
  },

  async count(
    symbol: string,
    interval: Interval,
    marketType: MarketType
  ): Promise<number> {
    const [result] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(klines)
      .where(
        and(
          eq(klines.symbol, symbol),
          eq(klines.interval, interval),
          eq(klines.marketType, marketType)
        )
      );

    return result?.count ?? 0;
  },

  async getRange(
    symbol: string,
    interval: Interval,
    marketType: MarketType
  ): Promise<KlineRange | null> {
    const [result] = await db
      .select({
        earliest: sql<Date>`min(open_time)`,
        latest: sql<Date>`max(open_time)`,
        count: sql<number>`count(*)::int`,
      })
      .from(klines)
      .where(
        and(
          eq(klines.symbol, symbol),
          eq(klines.interval, interval),
          eq(klines.marketType, marketType)
        )
      );

    if (!result || result.count === 0) return null;

    return {
      earliest: result.earliest,
      latest: result.latest,
      count: result.count,
    };
  },

  async findGaps(
    symbol: string,
    interval: Interval,
    marketType: MarketType,
    startTime: Date,
    endTime: Date
  ): Promise<KlineGap[]> {
    const intervalMs = INTERVAL_MS[interval];
    if (!intervalMs) return [];

    const gapBetween = (start: number, end: number, expectedCount = Math.floor((end - start) / intervalMs)): KlineGap[] =>
      expectedCount > 0 ? [{ start: new Date(start), end: new Date(end), expectedCount }] : [];

    const from = startTime.getTime();
    const to = endTime.getTime();
    const existingKlines = await this.findMany({
      symbol,
      interval,
      marketType,
      startTime,
      endTime,
    });

    const openTimes = existingKlines.map(({ openTime }) => openTime.getTime()).sort((a, b) => a - b);
    const firstOpenTime = openTimes[0];
    const lastOpenTime = openTimes.at(-1);
    if (firstOpenTime === undefined || lastOpenTime === undefined) {
      return [{ start: startTime, end: endTime, expectedCount: Math.floor((to - from) / intervalMs) }];
    }

    const beforeTheFirst = firstOpenTime > from + intervalMs ? gapBetween(from, firstOpenTime - intervalMs) : [];
    const betweenKlines = openTimes.slice(1).flatMap((openTime, index) => {
      const previousOpenTime = openTimes[index] ?? openTime;
      const timeDiff = openTime - previousOpenTime;
      if (timeDiff <= intervalMs * GAP_TOLERANCE_IN_INTERVALS) return [];
      return gapBetween(previousOpenTime + intervalMs, openTime - intervalMs, Math.floor(timeDiff / intervalMs) - 1);
    });
    const afterTheLast = lastOpenTime < to - intervalMs ? gapBetween(lastOpenTime + intervalMs, to) : [];

    return [...beforeTheFirst, ...betweenKlines, ...afterTheLast];
  },

  async hasKlinesInRange(
    symbol: string,
    interval: Interval,
    marketType: MarketType,
    startTime: Date,
    endTime: Date
  ): Promise<boolean> {
    const [result] = await db
      .select({ exists: sql<boolean>`exists(
        select 1 from klines
        where symbol = ${symbol}
        and interval = ${interval}
        and market_type = ${marketType}
        and open_time >= ${startTime}
        and open_time <= ${endTime}
      )` })
      .from(sql`(select 1) as dummy`);

    return result?.exists ?? false;
  },

  async countInRange(
    symbol: string,
    interval: Interval,
    marketType: MarketType,
    startTime: Date,
    endTime: Date
  ): Promise<number> {
    const [result] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(klines)
      .where(
        and(
          eq(klines.symbol, symbol),
          eq(klines.interval, interval),
          eq(klines.marketType, marketType),
          gte(klines.openTime, startTime),
          lte(klines.openTime, endTime)
        )
      );

    return result?.count ?? 0;
  },

  getIntervalMs(interval: Interval): number {
    return (INTERVAL_MS as Partial<Record<Interval, number>>)[interval] ?? TIME_MS.MINUTE;
  },
};

