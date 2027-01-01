import type { Kline } from './kline';

export const getKlineOpen = (kline: Kline): number => parseFloat(kline.open);

export const getKlineHigh = (kline: Kline): number => parseFloat(kline.high);

export const getKlineLow = (kline: Kline): number => parseFloat(kline.low);

export const getKlineClose = (kline: Kline): number => parseFloat(kline.close);

export const getKlineVolume = (kline: Kline): number => parseFloat(kline.volume);

export const getKlineQuoteVolume = (kline: Kline): number =>
  parseFloat(kline.quoteVolume);

export const getKlineTrades = (kline: Kline): number => kline.trades;

export const getKlineTakerBuyBaseVolume = (kline: Kline): number =>
  parseFloat(kline.takerBuyBaseVolume);

export const getKlineBuyPressure = (kline: Kline): number => {
  const totalVolume = parseFloat(kline.volume);
  if (totalVolume === 0) return 0.5;
  const buyVolume = parseFloat(kline.takerBuyBaseVolume);
  return buyVolume / totalVolume;
};
