import type { MarketType } from '@marketmind/types';
import { TIME_MS } from '../../constants';
import { logger } from '../../logging/logger';
import { SimpleCache } from '../../utils/cache';
import { readCoinGecko } from './coingecko';
import { TOP_COINS_CACHE_MINUTES } from './constants';
import { binanceSymbolOf, getValidBinanceSymbols } from './symbol-mapping';

interface CoinGeckoMarketData {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  market_cap: number;
  market_cap_rank: number;
  total_volume: number;
  price_change_24h: number;
  price_change_percentage_24h: number;
}

export interface TopCoin {
  binanceSymbol: string;
  coingeckoId: string;
  name: string;
  marketCapRank: number;
  marketCap: number;
  volume24h: number;
  priceChange24h: number;
  priceChangePercent24h: number;
  currentPrice: number;
}

const TOP_COINS_PATH =
  '/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=24h';
const MIN_FETCH_INTERVAL_MS = 10_000;

const fetchTopCoins = async (): Promise<CoinGeckoMarketData[] | null> => {
  const coins = await readCoinGecko(TOP_COINS_PATH);
  if (coins === null || Array.isArray(coins)) return coins;
  logger.warn('Invalid CoinGecko response format - expected array');
  return null;
};

const toTopCoin = (coin: CoinGeckoMarketData): TopCoin => ({
  binanceSymbol: binanceSymbolOf(coin.symbol),
  coingeckoId: coin.id,
  name: coin.name,
  marketCapRank: coin.market_cap_rank,
  marketCap: coin.market_cap,
  volume24h: coin.total_volume,
  priceChange24h: coin.price_change_24h,
  priceChangePercent24h: coin.price_change_percentage_24h,
  currentPrice: coin.current_price,
});

class MarketCapDataService {
  private readonly cache = new SimpleCache<CoinGeckoMarketData[]>(TOP_COINS_CACHE_MINUTES * TIME_MS.MINUTE);
  private lastFetchTimestamp = 0;

  async getTopCoinsByMarketCap(limit = 100, marketType: MarketType = 'FUTURES'): Promise<TopCoin[]> {
    const coins = this.cache.get() ?? await this.fetchCoins();
    if (coins.length === 0) return [];

    const validSymbols = new Set(await getValidBinanceSymbols(coins, marketType));
    return coins.map(toTopCoin).filter(({ binanceSymbol }) => validSymbols.has(binanceSymbol)).slice(0, limit);
  }

  private async fetchCoins(): Promise<CoinGeckoMarketData[]> {
    const now = Date.now();
    if (now - this.lastFetchTimestamp < MIN_FETCH_INTERVAL_MS) {
      logger.trace('Rate limiting CoinGecko fetch, returning empty');
      return [];
    }

    const coins = await fetchTopCoins();
    if (!coins || coins.length === 0) {
      logger.warn('Failed to fetch coins from CoinGecko');
      return [];
    }

    this.cache.set(coins);
    this.lastFetchTimestamp = now;
    return coins;
  }
}

let marketCapDataService: MarketCapDataService | null = null;

export const getMarketCapDataService = (): MarketCapDataService => {
  marketCapDataService ??= new MarketCapDataService();
  return marketCapDataService;
};
