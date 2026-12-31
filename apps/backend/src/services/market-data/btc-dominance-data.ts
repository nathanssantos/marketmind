import { TIME_MS } from '../../constants';
import { logger } from '../../logging/logger';
import { SimpleCache } from '../../utils/cache';
import { readCoinGecko, requestCoinGecko } from './coingecko';

interface BTCDominanceData {
  timestamp: number;
  btcDominance: number;
  ethDominance?: number;
  totalMarketCap?: number;
}

interface BTCDominanceHistoryPoint {
  timestamp: number;
  dominance: number;
}

type DominanceTrend = 'increasing' | 'decreasing' | 'stable';

interface BTCDominanceResult {
  current: number | null;
  change24h: number | null;
  trend: DominanceTrend;
  history: BTCDominanceHistoryPoint[];
}

interface CoinGeckoGlobal {
  data?: {
    market_cap_percentage?: { btc?: number; eth?: number | null };
    total_market_cap?: { usd?: number | null };
  };
}

interface CoinGeckoMarketChart {
  market_caps?: [timestamp: number, marketCap: number][];
}

const GLOBAL_PATH = '/global';
const DAILY_BTC_CHART_PATH = '/coins/bitcoin/market_chart?vs_currency=usd&days=30&interval=daily';

const CURRENT_TTL_MINUTES = 2;
const DAILY_HISTORY_TTL_HOURS = 6;
const DAILY_HISTORY_TTL_MS = DAILY_HISTORY_TTL_HOURS * TIME_MS.HOUR;
const HISTORY_DAYS = 31;
const HISTORY_TTL_MS = HISTORY_DAYS * TIME_MS.DAY;
const DAY_AGO_TOLERANCE_MINUTES = 10;
const DAY_AGO_TOLERANCE_MS = DAY_AGO_TOLERANCE_MINUTES * TIME_MS.MINUTE;
const STABLE_CHANGE_LIMIT = 0.5;

const trendOf = (change24h: number | null): DominanceTrend => {
  if (change24h === null) return 'stable';
  if (change24h > STABLE_CHANGE_LIMIT) return 'increasing';
  return change24h < -STABLE_CHANGE_LIMIT ? 'decreasing' : 'stable';
};

const latestPointPerDay = (points: BTCDominanceHistoryPoint[]): BTCDominanceHistoryPoint[] => {
  const byDay = new Map(points.map((point) => [Math.floor(point.timestamp / TIME_MS.DAY), point]));
  return Array.from(byDay.values()).sort((a, b) => a.timestamp - b.timestamp);
};

class BTCDominanceDataService {
  private readonly currentCache = new SimpleCache<BTCDominanceData>(CURRENT_TTL_MINUTES * TIME_MS.MINUTE);
  private dailyHistory: BTCDominanceHistoryPoint[] = [];
  private dailyHistoryFetchedAt = 0;
  private observed: BTCDominanceHistoryPoint[] = [];

  async getBTCDominance(): Promise<BTCDominanceData | null> {
    const cached = this.currentCache.get();
    if (cached) return cached;

    const data = await this.fetchCurrent();
    if (data) this.currentCache.set(data);
    return data;
  }

  async getBTCDominanceResult(): Promise<BTCDominanceResult> {
    const data = await this.getBTCDominance();
    if (!data) return { current: null, change24h: null, trend: 'stable', history: [] };

    const now = Date.now();
    this.observed.push({ dominance: data.btcDominance, timestamp: now });
    this.observed = this.observed.filter((point) => now - point.timestamp < HISTORY_TTL_MS);

    const history = latestPointPerDay([...await this.fetchDailyHistory(), ...this.observed]);
    const dayAgo = history.find((point) => point.timestamp >= now - TIME_MS.DAY - DAY_AGO_TOLERANCE_MS);
    const change24h = dayAgo ? data.btcDominance - dayAgo.dominance : null;

    return { current: data.btcDominance, change24h, trend: trendOf(change24h), history: history.slice(-HISTORY_DAYS) };
  }

  private async fetchDailyHistory(): Promise<BTCDominanceHistoryPoint[]> {
    const now = Date.now();
    if (this.dailyHistory.length > 0 && now - this.dailyHistoryFetchedAt < DAILY_HISTORY_TTL_MS) return this.dailyHistory;

    try {
      const [chartResponse, globalResponse] = await Promise.all([
        requestCoinGecko(DAILY_BTC_CHART_PATH),
        requestCoinGecko(GLOBAL_PATH),
      ]);
      if (!chartResponse.ok || !globalResponse.ok) return this.dailyHistory;

      const { market_caps: btcMarketCaps } = await chartResponse.json() as CoinGeckoMarketChart;
      const { data: global } = await globalResponse.json() as CoinGeckoGlobal;
      const totalMarketCap = global?.total_market_cap?.usd;
      if (!btcMarketCaps || !totalMarketCap) return this.dailyHistory;

      this.dailyHistory = btcMarketCaps.map(([timestamp, btcMarketCap]) => ({
        timestamp,
        dominance: (btcMarketCap / totalMarketCap) * 100,
      }));
      this.dailyHistoryFetchedAt = now;
    } catch (error) {
      logger.warn({ error }, 'Failed to fetch historical dominance data');
    }
    return this.dailyHistory;
  }

  private async fetchCurrent(): Promise<BTCDominanceData | null> {
    const global = await readCoinGecko(GLOBAL_PATH) as CoinGeckoGlobal | null;
    if (!global) return null;

    const btcDominance = global.data?.market_cap_percentage?.btc;
    if (!btcDominance) {
      logger.warn('Invalid CoinGecko response format');
      return null;
    }

    return {
      timestamp: Date.now(),
      btcDominance,
      ethDominance: global.data?.market_cap_percentage?.eth ?? undefined,
      totalMarketCap: global.data?.total_market_cap?.usd ?? undefined,
    };
  }
}

let btcDominanceDataService: BTCDominanceDataService | null = null;

export const getBTCDominanceDataService = (): BTCDominanceDataService => {
  btcDominanceDataService ??= new BTCDominanceDataService();
  return btcDominanceDataService;
};
