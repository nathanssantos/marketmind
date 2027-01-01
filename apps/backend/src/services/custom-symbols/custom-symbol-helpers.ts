import type { TimeInterval, MarketType } from '@marketmind/types';
import { TIME_MS } from '../../constants';
import { logger } from '../../logging/logger';

export type WeightingMethod = 'EQUAL' | 'MARKET_CAP' | 'CAPPED_MARKET_CAP' | 'SQRT_MARKET_CAP' | 'MANUAL';

export interface ComponentState {
  id: number;
  symbol: string;
  marketType: MarketType;
  coingeckoId: string | null;
  weight: number;
  basePrice: number;
  currentPrice: number;
}

export interface CustomSymbolState {
  id: number;
  symbol: string;
  name: string;
  baseValue: number;
  weightingMethod: WeightingMethod;
  capPercent: number | null;
  rebalanceIntervalDays: number;
  lastRebalancedAt: Date | null;
  components: ComponentState[];
}

const COINGECKO_CACHE_MINUTES = 5;
export const COINGECKO_CACHE_TTL_MS = COINGECKO_CACHE_MINUTES * TIME_MS.MINUTE;
const MAX_CAP_ROUNDS = 20;
const NEGLIGIBLE_EXCESS = 0.0001;
export const DEFAULT_REBALANCE_DAYS = 30;

export const KLINE_INTERVALS: TimeInterval[] = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
];

let marketCapCache: { data: Map<string, number>; timestamp: number } | null = null;

const applyCap = (weights: number[], cap: number): number[] => {
  const isCapped = (weight: number): boolean => weight >= cap;
  let result = weights;
  for (let round = 0; round < MAX_CAP_ROUNDS; round++) {
    const excess = result.filter(isCapped).reduce((sum, weight) => sum + (weight - cap), 0);
    const uncappedCount = result.filter((weight) => !isCapped(weight)).length;
    if (excess < NEGLIGIBLE_EXCESS || uncappedCount === 0) break;
    result = result.map((weight) => (isCapped(weight) ? cap : weight + excess / uncappedCount));
  }
  return result;
};

const equalWeights = (count: number): number[] => Array<number>(count).fill(1 / count);

export const computeWeights = (method: WeightingMethod, marketCaps: number[], capPercent?: number): number[] => {
  if (method === 'EQUAL') return equalWeights(marketCaps.length);

  const sizes = method === 'SQRT_MARKET_CAP' ? marketCaps.map(Math.sqrt) : marketCaps;
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total === 0) return equalWeights(marketCaps.length);

  const weights = sizes.map((size) => size / total);
  return method === 'CAPPED_MARKET_CAP' && capPercent ? applyCap(weights, capPercent / 100) : weights;
};

const fetchMarketCaps = async (coingeckoIds: string[]): Promise<Map<string, number>> => {
  const cached = marketCapCache;
  if (cached && Date.now() - cached.timestamp < COINGECKO_CACHE_TTL_MS && coingeckoIds.every((id) => cached.data.has(id))) {
    return cached.data;
  }

  const ids = coingeckoIds.join(',');
  const url = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${ids}&order=market_cap_desc&per_page=100&page=1`;
  const response = await fetch(url);

  if (!response.ok) {
    logger.warn({ status: response.status }, 'CoinGecko API request failed');
    return new Map();
  }

  const coins = await response.json() as { id: string; market_cap: number | null }[];
  const marketCaps = new Map(coins.map((coin) => [coin.id, coin.market_cap ?? 0]));
  marketCapCache = { data: marketCaps, timestamp: Date.now() };
  return marketCaps;
};

export const fetchComponentMarketCaps = async (components: { coingeckoId?: string | null }[]): Promise<number[] | null> => {
  const coingeckoIds = components.flatMap(({ coingeckoId }) => (coingeckoId ? [coingeckoId] : []));
  if (coingeckoIds.length === 0) return null;
  const marketCaps = await fetchMarketCaps(coingeckoIds);
  return components.map(({ coingeckoId }) => (coingeckoId ? marketCaps.get(coingeckoId) ?? 0 : 0));
};

const fetchTickerPrice = async (tickerUrl: string, symbol: string): Promise<number | null> => {
  const response = await fetch(`${tickerUrl}?symbol=${symbol}`);
  if (!response.ok) return null;
  const { price } = await response.json() as { price: string };
  return parseFloat(price);
};

export const fetchBinancePrice = async (symbol: string): Promise<number> => {
  const price = await fetchTickerPrice('https://api.binance.com/api/v3/ticker/price', symbol)
    ?? await fetchTickerPrice('https://fapi.binance.com/fapi/v1/ticker/price', symbol);
  if (price === null) throw new Error(`Failed to fetch price for ${symbol}`);
  return price;
};

export const computeIndexPrice = (state: CustomSymbolState): number => {
  const priced = state.components.filter(({ basePrice, currentPrice }) => basePrice > 0 && currentPrice > 0);
  return state.baseValue * priced.reduce((sum, { weight, basePrice, currentPrice }) => sum + weight * (currentPrice / basePrice), 0);
};

export const mapDbComponentToState = (c: {
  id: number;
  symbol: string;
  marketType: string;
  coingeckoId: string | null;
  weight: string;
  basePrice: string | null;
}): ComponentState => ({
  id: c.id,
  symbol: c.symbol,
  marketType: c.marketType as MarketType,
  coingeckoId: c.coingeckoId,
  weight: parseFloat(c.weight),
  basePrice: c.basePrice ? parseFloat(c.basePrice) : 0,
  currentPrice: 0,
});

export const mapDbSymbolToState = (
  cs: {
    id: number;
    symbol: string;
    name: string;
    baseValue: string;
    weightingMethod: string;
    capPercent: string | null;
    rebalanceIntervalDays: number | null;
    lastRebalancedAt: Date | null;
  },
  components: ComponentState[]
): CustomSymbolState => ({
  id: cs.id,
  symbol: cs.symbol,
  name: cs.name,
  baseValue: parseFloat(cs.baseValue),
  weightingMethod: cs.weightingMethod as WeightingMethod,
  capPercent: cs.capPercent ? parseFloat(cs.capPercent) : null,
  rebalanceIntervalDays: cs.rebalanceIntervalDays ?? DEFAULT_REBALANCE_DAYS,
  lastRebalancedAt: cs.lastRebalancedAt,
  components,
});
