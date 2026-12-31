import type { Kline } from '@marketmind/types';
import { getKlineTakerBuyBaseVolume, getKlineVolume } from '@marketmind/types';

export interface DeltaVolumeResult {
  delta: number[];
  cumulativeDelta: number[];
  buyVolume: number[];
  sellVolume: number[];
}

export const calculateDeltaVolume = (klines: Kline[]): DeltaVolumeResult => {
  const buyVolume = klines.map(getKlineTakerBuyBaseVolume);
  const sellVolume = klines.map((kline) => getKlineVolume(kline) - getKlineTakerBuyBaseVolume(kline));
  const delta = klines.map((kline) => {
    const bought = getKlineTakerBuyBaseVolume(kline);
    return bought - (getKlineVolume(kline) - bought);
  });
  let total = 0;
  const cumulativeDelta = delta.map((value) => (total += value));

  return { delta, cumulativeDelta, buyVolume, sellVolume };
};
