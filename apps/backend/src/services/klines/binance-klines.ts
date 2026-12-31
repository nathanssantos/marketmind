import type { MarketType } from '@marketmind/types';

export const BINANCE_KLINES_URL: Record<MarketType, string> = {
  SPOT: 'https://api.binance.com/api/v3/klines',
  FUTURES: 'https://fapi.binance.com/fapi/v1/klines',
};

type BinanceKlineRow = [
  openTime: number,
  open: string,
  high: string,
  low: string,
  close: string,
  volume: string,
  closeTime: number,
  quoteVolume: string,
  trades: number,
  takerBuyBaseVolume: string,
  takerBuyQuoteVolume: string,
];

export interface BinanceKline {
  openTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  closeTime: number;
  quoteVolume: string;
  trades: number;
  takerBuyBaseVolume: string;
  takerBuyQuoteVolume: string;
}

const klineOf = ([
  openTime, open, high, low, close, volume, closeTime, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume,
]: BinanceKlineRow): BinanceKline => ({
  openTime, open, high, low, close, volume, closeTime, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume,
});

export const readBinanceKlines = async (response: Pick<Response, 'json'>): Promise<BinanceKline[]> => {
  const rows: unknown = await response.json();
  return Array.isArray(rows) ? (rows as BinanceKlineRow[]).map(klineOf) : [];
};

export const fetchBinanceKlinesBatch = async (
  symbol: string,
  interval: string,
  startTime: number,
  endTime: number,
  marketType: MarketType,
): Promise<Map<number, BinanceKline>> => {
  const url = `${BINANCE_KLINES_URL[marketType]}?symbol=${symbol.toUpperCase()}&interval=${interval}&startTime=${startTime}&endTime=${endTime}&limit=1000`;

  try {
    const response = await fetch(url);
    if (!response.ok) return new Map();
    return new Map((await readBinanceKlines(response)).map((kline) => [kline.openTime, kline]));
  } catch {
    return new Map();
  }
};
