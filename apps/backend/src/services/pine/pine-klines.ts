import type { SignalCandle } from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';

export interface PineTSKline {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
  quoteAssetVolume: number;
  numberOfTrades: number;
  takerBuyBaseAssetVolume: number;
  takerBuyQuoteAssetVolume: number;
  ignore: number;
}

export const mapKlineToPineTS = (kline: Kline): PineTSKline => ({
  openTime: kline.openTime,
  open: parseFloat(kline.open),
  high: parseFloat(kline.high),
  low: parseFloat(kline.low),
  close: parseFloat(kline.close),
  volume: parseFloat(kline.volume),
  closeTime: kline.closeTime,
  quoteAssetVolume: parseFloat(kline.quoteVolume),
  numberOfTrades: kline.trades,
  takerBuyBaseAssetVolume: parseFloat(kline.takerBuyBaseVolume),
  takerBuyQuoteAssetVolume: parseFloat(kline.takerBuyQuoteVolume),
  ignore: 0,
});

export const toSignalCandle = ({ openTime, open, high, low, close }: Kline): SignalCandle => ({
  openTime,
  open: Number(open),
  high: Number(high),
  low: Number(low),
  close: Number(close),
});
