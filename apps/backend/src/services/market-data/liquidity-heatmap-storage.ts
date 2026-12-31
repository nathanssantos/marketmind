import type { LiquidityHeatmapBucket } from '@marketmind/types';
import { and, eq, gte } from 'drizzle-orm';
import { LIQUIDITY_HEATMAP } from '../../constants/heatmap';
import { db } from '../../db/client';
import { liquidityHeatmapBuckets } from '../../db/schema';
import { largestBucketQuantity } from './liquidity-heatmap-bins';

interface StoredHeatmapBucket {
  bucket: LiquidityHeatmapBucket;
  maxQuantity: number;
}

export const readHeatmapBuckets = async (symbol: string): Promise<StoredHeatmapBucket[]> => {
  const cutoff = new Date(Date.now() - LIQUIDITY_HEATMAP.MAX_DB_AGE_MS);
  const rows = await db
    .select()
    .from(liquidityHeatmapBuckets)
    .where(and(eq(liquidityHeatmapBuckets.symbol, symbol), gte(liquidityHeatmapBuckets.bucketTime, cutoff)))
    .orderBy(liquidityHeatmapBuckets.bucketTime);

  return rows.map((row) => ({
    bucket: {
      time: row.bucketTime.getTime(),
      bids: JSON.parse(row.bids) as Record<string, number>,
      asks: JSON.parse(row.asks) as Record<string, number>,
    },
    maxQuantity: parseFloat(row.maxQuantity),
  }));
};

export const storeHeatmapBuckets = async (symbol: string, priceBinSize: number, buckets: LiquidityHeatmapBucket[]): Promise<void> => {
  const rows = buckets.map((bucket) => ({
    symbol,
    bucketTime: new Date(bucket.time),
    priceBinSize: String(priceBinSize),
    bids: JSON.stringify(bucket.bids),
    asks: JSON.stringify(bucket.asks),
    maxQuantity: String(largestBucketQuantity(bucket)),
  }));
  await db.insert(liquidityHeatmapBuckets).values(rows).onConflictDoNothing();
};
