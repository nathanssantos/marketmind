import type { Kline } from '@marketmind/types';

const WICK_WEIGHT = 1;
const BODY_WEIGHT = 2;

export interface VolumeLevel {
  price: number;
  volume: number;
  buyVolume: number;
}

export interface VolumeProfile {
  levels: VolumeLevel[];
  pointOfControl: number;
  maxVolume: number;
}

interface PriceBuckets {
  priceMin: number;
  bucketSize: number;
  volumes: number[];
  buyVolumes: number[];
}

const priceRangeOf = (klines: Kline[], start: number, end: number): { min: number; max: number } => {
  let min = Infinity;
  let max = -Infinity;
  for (let index = start; index < end; index++) {
    const kline = klines[index];
    if (!kline) continue;
    const low = parseFloat(kline.low);
    const high = parseFloat(kline.high);
    if (low < min) min = low;
    if (high > max) max = high;
  }
  return { min, max };
};

const midPriceOf = ({ priceMin, bucketSize }: PriceBuckets, bucket: number): number => priceMin + (bucket + 0.5) * bucketSize;

const spreadVolume = (buckets: PriceBuckets, kline: Kline): void => {
  const { priceMin, bucketSize, volumes, buyVolumes } = buckets;
  const open = parseFloat(kline.open);
  const close = parseFloat(kline.close);
  const high = parseFloat(kline.high);
  const low = parseFloat(kline.low);
  const volume = parseFloat(kline.volume);
  if (high - low <= 0 || volume <= 0) return;

  const bodyBottom = Math.min(open, close);
  const bodyTop = Math.max(open, close);
  const buyRatio = parseFloat(kline.takerBuyBaseVolume) / volume;
  const lowBucket = Math.max(0, Math.floor((low - priceMin) / bucketSize));
  const highBucket = Math.min(volumes.length - 1, Math.floor((high - priceMin) / bucketSize));
  const bucketCount = highBucket - lowBucket + 1;

  for (let bucket = lowBucket; bucket <= highBucket; bucket++) {
    const midPrice = midPriceOf(buckets, bucket);
    const weight = midPrice >= bodyBottom && midPrice <= bodyTop ? BODY_WEIGHT : WICK_WEIGHT;
    const share = (volume * weight) / (bucketCount + weight - WICK_WEIGHT);
    volumes[bucket] = (volumes[bucket] ?? 0) + share;
    buyVolumes[bucket] = (buyVolumes[bucket] ?? 0) + share * buyRatio;
  }
};

const profileOf = (buckets: PriceBuckets): VolumeProfile | null => {
  const levels: VolumeLevel[] = [];
  let maxVolume = 0;
  let pointOfControl = 0;
  for (let bucket = 0; bucket < buckets.volumes.length; bucket++) {
    const volume = buckets.volumes[bucket] ?? 0;
    if (volume <= 0) continue;
    const price = midPriceOf(buckets, bucket);
    if (volume > maxVolume) {
      maxVolume = volume;
      pointOfControl = price;
    }
    levels.push({ price, volume, buyVolume: buckets.buyVolumes[bucket] ?? 0 });
  }
  return maxVolume > 0 ? { levels, pointOfControl, maxVolume } : null;
};

export const buildVolumeProfile = (klines: Kline[], start: number, end: number, bucketCount: number): VolumeProfile | null => {
  const { min, max } = priceRangeOf(klines, start, end);
  if (max <= min) return null;

  const buckets: PriceBuckets = {
    priceMin: min,
    bucketSize: (max - min) / bucketCount,
    volumes: new Array<number>(bucketCount).fill(0),
    buyVolumes: new Array<number>(bucketCount).fill(0),
  };
  for (let index = start; index < end; index++) {
    const kline = klines[index];
    if (kline) spreadVolume(buckets, kline);
  }
  return profileOf(buckets);
};
