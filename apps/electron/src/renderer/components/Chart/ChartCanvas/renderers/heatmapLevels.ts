import { HEATMAP_BUCKET_DURATION_MS, HEATMAP_MAX_BUCKETS, type LiquidityHeatmapBucket } from '@marketmind/types';

type QuantityByPrice = Map<number, number>;

interface HeatmapLevels {
  bids: QuantityByPrice;
  asks: QuantityByPrice;
}

interface KnownColumn {
  first: LiquidityHeatmapBucket;
  beforeLast: LiquidityHeatmapBucket | undefined;
  last: LiquidityHeatmapBucket;
  count: number;
  settled: HeatmapLevels;
  levels: HeatmapLevels;
}

const MAX_KNOWN_COLUMNS = 2 * HEATMAP_MAX_BUCKETS;
const NO_LEVELS: HeatmapLevels = { bids: new Map(), asks: new Map() };
const columnsByBuckets = new WeakMap<LiquidityHeatmapBucket[], Map<string, KnownColumn>>();

const keepLargest = (target: QuantityByPrice, quantities: Record<string, number>): void => {
  for (const key in quantities) {
    const price = Number(key);
    const quantity = quantities[key] ?? 0;
    if (quantity > (target.get(price) ?? 0)) target.set(price, quantity);
  }
};

const withBucket = ({ bids, asks }: HeatmapLevels, bucket: LiquidityHeatmapBucket): HeatmapLevels => {
  const merged = { bids: new Map(bids), asks: new Map(asks) };
  keepLargest(merged.bids, bucket.bids);
  keepLargest(merged.asks, bucket.asks);
  return merged;
};

const mergeBuckets = (buckets: LiquidityHeatmapBucket[]): HeatmapLevels => {
  const merged: HeatmapLevels = { bids: new Map(), asks: new Map() };
  for (const bucket of buckets) {
    keepLargest(merged.bids, bucket.bids);
    keepLargest(merged.asks, bucket.asks);
  }
  return merged;
};

const knownColumnsOf = (buckets: LiquidityHeatmapBucket[]): Map<string, KnownColumn> => {
  const known = columnsByBuckets.get(buckets);
  if (known && known.size <= MAX_KNOWN_COLUMNS) return known;
  const columns = new Map<string, KnownColumn>();
  columnsByBuckets.set(buckets, columns);
  return columns;
};

const levelsOfRange = (buckets: LiquidityHeatmapBucket[], from: number, to: number, key: string): HeatmapLevels => {
  const first = buckets[from];
  const last = buckets[to - 1];
  if (to <= from || !first || !last) return NO_LEVELS;
  const columns = knownColumnsOf(buckets);
  const beforeLast = to - from > 1 ? buckets[to - 2] : undefined;
  const count = to - from;
  const known = columns.get(key);
  const isSameRange = known?.first === first && known.beforeLast === beforeLast && known.count === count;
  if (isSameRange && known.last === last) return known.levels;

  const settled = isSameRange ? known.settled : mergeBuckets(buckets.slice(from, to - 1));
  const levels = withBucket(settled, last);
  columns.set(key, { first, beforeLast, last, count, settled, levels });
  return levels;
};

const startOf = (buckets: LiquidityHeatmapBucket[], index: number): number => buckets[index]?.time ?? Infinity;

export const heatmapLevelsBetween = (
  buckets: LiquidityHeatmapBucket[],
  openTime: number,
  closeTime: number,
  searchStart: number,
): HeatmapLevels & { nextSearchStart: number } => {
  let from = searchStart;
  while (startOf(buckets, from) + HEATMAP_BUCKET_DURATION_MS <= openTime) from += 1;
  let to = from;
  while (startOf(buckets, to) < closeTime) to += 1;
  const levels = levelsOfRange(buckets, from, to, `${openTime}:${closeTime}`);
  return { ...levels, nextSearchStart: Math.max(from, to - 1) };
};
