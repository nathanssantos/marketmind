import type { EstimatedLiquidationLevel, LiquidityHeatmapBucket } from '@marketmind/types';
import { LIQUIDITY_HEATMAP } from '../../constants/heatmap';
import { COMMON_LEVERAGES, PRICE_BIN_SIZES, SMALLEST_PRICE_BIN_SIZE } from './constants';

type QuantityByPrice = Map<number, number>;

export interface OrderBookSides {
  bids: QuantityByPrice;
  asks: QuantityByPrice;
}

export interface OpenBucket extends OrderBookSides {
  time: number;
}

const MAINTENANCE_MARGIN_RATE = 0.004;

export const priceBinSizeFor = (price: number): number =>
  PRICE_BIN_SIZES.find(({ minPrice }) => price >= minPrice)?.binSize ?? SMALLEST_PRICE_BIN_SIZE;

export const alignToBucket = (timestamp: number): number =>
  Math.floor(timestamp / LIQUIDITY_HEATMAP.BUCKET_DURATION_MS) * LIQUIDITY_HEATMAP.BUCKET_DURATION_MS;

const accumulateIntoBins = (source: QuantityByPrice, target: QuantityByPrice, binSize: number): void => {
  for (const [price, quantity] of source) {
    const binned = Math.round(price / binSize) * binSize;
    target.set(binned, (target.get(binned) ?? 0) + quantity);
  }
};

export const accumulateBook = (book: OrderBookSides, bucket: OpenBucket, binSize: number): void => {
  accumulateIntoBins(book.bids, bucket.bids, binSize);
  accumulateIntoBins(book.asks, bucket.asks, binSize);
};

const quantityRecord = (quantities: QuantityByPrice): Record<string, number> => Object.fromEntries(quantities);

export const toHeatmapBucket = ({ time, bids, asks }: OpenBucket): LiquidityHeatmapBucket => ({
  time,
  bids: quantityRecord(bids),
  asks: quantityRecord(asks),
});

const largestQuantity = (quantities: Record<string, number>): number => {
  let largest = 0;
  for (const quantity of Object.values(quantities)) if (quantity > largest) largest = quantity;
  return largest;
};

export const largestBucketQuantity = ({ bids, asks }: LiquidityHeatmapBucket): number =>
  Math.max(largestQuantity(bids), largestQuantity(asks));

export const estimateMidPrice = ({ bids, asks }: OrderBookSides): number => {
  let bestBid = 0;
  let bestAsk = Infinity;
  for (const price of bids.keys()) if (price > bestBid) bestBid = price;
  for (const price of asks.keys()) if (price < bestAsk) bestAsk = price;
  if (bestAsk === Infinity) return bestBid;
  return bestBid === 0 ? bestAsk : (bestBid + bestAsk) / 2;
};

export const estimateLiquidationLevels = (price: number): EstimatedLiquidationLevel[] => {
  if (price <= 0) return [];
  return COMMON_LEVERAGES.flatMap((leverage) => [
    { price: price * (1 - (1 / leverage) + MAINTENANCE_MARGIN_RATE), side: 'LONG' as const, leverage },
    { price: price * (1 + (1 / leverage) - MAINTENANCE_MARGIN_RATE), side: 'SHORT' as const, leverage },
  ]);
};
