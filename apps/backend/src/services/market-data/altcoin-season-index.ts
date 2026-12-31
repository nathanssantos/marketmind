import type { MarketType } from '@marketmind/types';
import { ALTCOIN_SEASON, INDICATOR_CACHE } from '../../constants';
import { KeyedCache } from '../../utils/cache';
import { get24hrTickerData } from '../binance/binance-exchange-info';
import { logger } from '../../logging/logger';
import { getMarketCapDataService } from './market-cap-data';

export type SeasonType = 'ALT_SEASON' | 'BTC_SEASON' | 'NEUTRAL';

interface SymbolPerformance {
  symbol: string;
  performance: number;
}

interface AltcoinSeasonResult {
  seasonType: SeasonType;
  altSeasonIndex: number;
  altsOutperformingBtc: number;
  totalAltsAnalyzed: number;
  btcPerformance24h: number;
  avgAltPerformance24h: number;
  topPerformers: SymbolPerformance[];
  worstPerformers: SymbolPerformance[];
  timestamp: Date;
}

const BTC_SYMBOL = 'BTCUSDT';
const TOP_COINS_COUNT = ALTCOIN_SEASON.DEFAULT_TOP_COINS;

const neutralResult = (): AltcoinSeasonResult => ({
  seasonType: 'NEUTRAL',
  altSeasonIndex: ALTCOIN_SEASON.NEUTRAL_INDEX,
  altsOutperformingBtc: 0,
  totalAltsAnalyzed: 0,
  btcPerformance24h: 0,
  avgAltPerformance24h: 0,
  topPerformers: [],
  worstPerformers: [],
  timestamp: new Date(),
});

const seasonOf = (altSeasonIndex: number): SeasonType => {
  if (altSeasonIndex >= ALTCOIN_SEASON.ALT_SEASON_THRESHOLD) return 'ALT_SEASON';
  return altSeasonIndex <= ALTCOIN_SEASON.BTC_SEASON_THRESHOLD ? 'BTC_SEASON' : 'NEUTRAL';
};

const compareWithBtc = (btcPerformance24h: number, alts: SymbolPerformance[]): AltcoinSeasonResult => {
  const totalAltsAnalyzed = alts.length;
  const altsOutperformingBtc = alts.filter(({ performance }) => performance > btcPerformance24h).length;
  const altSeasonIndex = (altsOutperformingBtc / totalAltsAnalyzed) * 100;
  const bestFirst = [...alts].sort((a, b) => b.performance - a.performance);

  return {
    seasonType: seasonOf(altSeasonIndex),
    altSeasonIndex,
    altsOutperformingBtc,
    totalAltsAnalyzed,
    btcPerformance24h,
    avgAltPerformance24h: alts.reduce((sum, { performance }) => sum + performance, 0) / totalAltsAnalyzed,
    topPerformers: bestFirst.slice(0, ALTCOIN_SEASON.TOP_PERFORMERS_COUNT),
    worstPerformers: bestFirst.slice(-ALTCOIN_SEASON.TOP_PERFORMERS_COUNT).reverse(),
    timestamp: new Date(),
  };
};

const calculateIndex = async (marketType: MarketType): Promise<AltcoinSeasonResult> => {
  try {
    const topCoins = await getMarketCapDataService().getTopCoinsByMarketCap(TOP_COINS_COUNT + 1, marketType);
    const symbols = topCoins.map(({ binanceSymbol }) => binanceSymbol);
    const altSymbols = symbols.filter((symbol) => symbol !== BTC_SYMBOL).slice(0, TOP_COINS_COUNT);

    if (!symbols.includes(BTC_SYMBOL) || altSymbols.length === 0) {
      logger.warn('[AltcoinSeasonIndex] No BTC or alt data available');
      return neutralResult();
    }

    const tickers = await get24hrTickerData([BTC_SYMBOL, ...altSymbols], marketType);
    const btcTicker = tickers.get(BTC_SYMBOL);
    if (!btcTicker) {
      logger.warn('[AltcoinSeasonIndex] BTC ticker not available');
      return neutralResult();
    }

    const alts = altSymbols.flatMap((symbol) => {
      const ticker = tickers.get(symbol);
      return ticker ? [{ symbol, performance: ticker.priceChangePercent }] : [];
    });
    if (alts.length === 0) return neutralResult();

    const result = compareWithBtc(btcTicker.priceChangePercent, alts);
    logger.trace(result, '[AltcoinSeasonIndex] Index calculated');
    return result;
  } catch (error) {
    logger.error({ error }, '[AltcoinSeasonIndex] Error calculating index');
    return neutralResult();
  }
};

class AltcoinSeasonIndexService {
  private readonly cache = new KeyedCache<AltcoinSeasonResult>(INDICATOR_CACHE.ALTCOIN_SEASON_TTL);

  async getAltcoinSeasonIndex({ marketType = 'FUTURES' }: { marketType?: MarketType } = {}): Promise<AltcoinSeasonResult> {
    const cached = this.cache.get(marketType);
    if (cached) return cached;

    const result = await calculateIndex(marketType);
    this.cache.set(marketType, result);
    return result;
  }
}

let altcoinSeasonIndexService: AltcoinSeasonIndexService | null = null;

export const getAltcoinSeasonIndexService = (): AltcoinSeasonIndexService => {
  altcoinSeasonIndexService ??= new AltcoinSeasonIndexService();
  return altcoinSeasonIndexService;
};
