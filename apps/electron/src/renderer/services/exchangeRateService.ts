const BINANCE_TICKER_URL = 'https://api.binance.com/api/v3/ticker/price';
const EUR_RATES_URL = 'https://open.er-api.com/v6/latest/EUR';
const CACHE_TTL_MS = 60000;
const UNKNOWN_PAIR_RATE = 1;

const BINANCE_SYMBOL_BY_PAIR: Partial<Record<string, string>> = {
  'USDT:BRL': 'USDTBRL',
  'USD:BRL': 'USDTBRL',
  'BTC:USDT': 'BTCUSDT',
  'ETH:USDT': 'ETHUSDT',
  'BTC:BRL': 'BTCBRL',
  'ETH:BRL': 'ETHBRL',
};

const FALLBACK_RATES: Partial<Record<string, number>> = {
  'USDT:BRL': 6.0,
  'USD:BRL': 6.0,
  'EUR:BRL': 6.5,
  'BTC:USDT': 100000,
  'ETH:USDT': 3000,
};

interface CachedRate {
  rate: number;
  timestamp: number;
}

const rateCache = new Map<string, CachedRate>();

const pairKeyOf = (from: string, to: string): string => `${from}:${to}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const fetchJson = async (url: string): Promise<Record<string, unknown>> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error('Invalid response');
  return body;
};

const requirePositiveRate = (rate: number): number => {
  if (isNaN(rate) || rate <= 0) throw new Error('Invalid rate');
  return rate;
};

const fetchBinanceRate = async (symbol: string): Promise<number> => {
  const { price } = await fetchJson(`${BINANCE_TICKER_URL}?symbol=${symbol}`);
  return requirePositiveRate(parseFloat(String(price)));
};

const fetchEurUsdRate = async (): Promise<number> => {
  try {
    const { rates } = await fetchJson(EUR_RATES_URL);
    return requirePositiveRate(isRecord(rates) && typeof rates['USD'] === 'number' ? rates['USD'] : NaN);
  } catch {
    return UNKNOWN_PAIR_RATE;
  }
};

const fetchRate = async (from: string, to: string): Promise<number> => {
  const directSymbol = BINANCE_SYMBOL_BY_PAIR[pairKeyOf(from, to)];
  if (directSymbol) return fetchBinanceRate(directSymbol);

  const invertedPair = { from: to, to: from };
  const invertedSymbol = BINANCE_SYMBOL_BY_PAIR[pairKeyOf(invertedPair.from, invertedPair.to)];
  if (invertedSymbol) return 1 / await fetchBinanceRate(invertedSymbol);

  if (from === 'EUR') return await fetchEurUsdRate() * await fetchExchangeRate('USD', to);
  return FALLBACK_RATES[pairKeyOf(from, to)] ?? UNKNOWN_PAIR_RATE;
};

export const fetchExchangeRate = async (from: string, to: string): Promise<number> => {
  if (from === to) return 1;

  const pairKey = pairKeyOf(from, to);
  const cached = rateCache.get(pairKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) return cached.rate;

  try {
    const rate = await fetchRate(from, to);
    rateCache.set(pairKey, { rate, timestamp: Date.now() });
    return rate;
  } catch {
    return rateCache.get(pairKey)?.rate ?? FALLBACK_RATES[pairKey] ?? UNKNOWN_PAIR_RATE;
  }
};

export const fetchUsdtBrlRate = (): Promise<number> => fetchExchangeRate('USDT', 'BRL');

export const getCachedRate = (from = 'USDT', to = 'BRL'): number | null =>
  rateCache.get(pairKeyOf(from, to))?.rate ?? null;

export const clearRateCache = (): void => {
  rateCache.clear();
};
