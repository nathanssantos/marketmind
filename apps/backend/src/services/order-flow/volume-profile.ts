import type { AggTrade, VolumeProfile, VolumeProfileLevel } from '@marketmind/types';
import { ORDER_FLOW } from '../../constants/order-flow';

export type VolumeByPrice = Map<number, { buy: number; sell: number }>;

const dropSmallestLevels = (volumeByPrice: VolumeByPrice): void => {
  const excess = volumeByPrice.size - ORDER_FLOW.VOLUME_PROFILE_MAX_LEVELS;
  if (excess <= 0) return;
  const smallestFirst = Array.from(volumeByPrice).sort(([, a], [, b]) => (a.buy + a.sell) - (b.buy + b.sell));
  for (const [price] of smallestFirst.slice(0, excess)) volumeByPrice.delete(price);
};

export const addToVolumeProfile = (volumeByPrice: VolumeByPrice, trade: AggTrade): void => {
  const level = Math.round(trade.price / ORDER_FLOW.DEFAULT_TICK_SIZE) * ORDER_FLOW.DEFAULT_TICK_SIZE;
  const volume = volumeByPrice.get(level) ?? { buy: 0, sell: 0 };
  if (trade.isBuyerMaker) volume.sell += trade.quantity;
  else volume.buy += trade.quantity;
  volumeByPrice.set(level, volume);
  dropSmallestLevels(volumeByPrice);
};

const valueAreaPrices = (largestFirst: VolumeProfileLevel[], totalVolume: number): number[] => {
  const targetVolume = totalVolume * ORDER_FLOW.VALUE_AREA_COVERAGE;
  const prices: number[] = [];
  let coveredVolume = 0;
  for (const { price, volume } of largestFirst) {
    if (coveredVolume >= targetVolume) break;
    coveredVolume += volume;
    prices.push(price);
  }
  return prices;
};

export const summarizeVolumeProfile = (volumeByPrice: VolumeByPrice): VolumeProfile | null => {
  const levels = Array.from(volumeByPrice, ([price, { buy, sell }]) => ({ price, volume: buy + sell, buyVolume: buy, sellVolume: sell }));
  const totalVolume = levels.reduce((sum, { volume }) => sum + volume, 0);

  const [largest] = [...levels].sort((a, b) => b.volume - a.volume);
  if (!largest) return null;

  levels.sort((a, b) => a.price - b.price);
  const areaPrices = valueAreaPrices([...levels].sort((a, b) => b.volume - a.volume), totalVolume);

  return {
    levels,
    poc: largest.price,
    valueAreaHigh: Math.max(...areaPrices),
    valueAreaLow: Math.min(...areaPrices),
  };
};
