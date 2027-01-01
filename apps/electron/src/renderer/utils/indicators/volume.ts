import { calculateSMA } from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';

const DEFAULT_VOLUME_PERIOD = 20;

const TIMEFRAME_TO_VOLUME_MA_PERIOD: Record<string, number> = {
  '1m': 20,
  '3m': 20,
  '5m': 20,
  '15m': 20,
  '30m': 20,
  '1h': 20,
  '2h': 20,
  '4h': 20,
  '6h': 20,
  '8h': 20,
  '12h': 20,
  '1d': 20,
  '3d': 14,
  '1w': 10,
  '1M': 10,
  '1y': 5,
};


export interface VolumeMovingAverage {
  values: (number | null)[];
  period: number;
}

export const getVolumeMAPeriod = (timeframe: string): number => {
  return TIMEFRAME_TO_VOLUME_MA_PERIOD[timeframe] ?? DEFAULT_VOLUME_PERIOD;
};

export const calculateVolumeMA = (
  klines: Kline[],
  period: number = DEFAULT_VOLUME_PERIOD,
): VolumeMovingAverage => {
  if (klines.length === 0 || period <= 0) {
    return { values: [], period };
  }

  const volumeKlines = klines.map((c) => ({
    openTime: c.openTime,
    closeTime: c.closeTime,
    open: c.volume,
    high: c.volume,
    low: c.volume,
    close: c.volume,
    volume: c.volume,
    quoteVolume: '0',
    trades: 0,
    takerBuyBaseVolume: '0',
    takerBuyQuoteVolume: '0',
  }));

  const values = calculateSMA(volumeKlines, period);

  return { values, period };
};
