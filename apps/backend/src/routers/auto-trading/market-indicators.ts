import { AUTO_TRADING_CONFIG } from '@marketmind/types';
import { z } from 'zod';
import { getBinanceFuturesDataService } from '../../services/binance/binance-futures-data';
import { checkAdxCondition } from '../../services/filters/adx-filter';
import { getBtcTrendEmaInfoWithHistory } from '../../services/filters/btc-correlation-filter';
import { getAltcoinSeasonIndexService } from '../../services/market-data/altcoin-season-index';
import { getBTCDominanceDataService } from '../../services/market-data/btc-dominance-data';
import { getFearGreedDataService } from '../../services/market-data/fear-greed-data';
import { getIndicatorHistoryService } from '../../services/market-data/indicator-history';
import { getOnChainDataService } from '../../services/market-data/on-chain-data';
import { getOrderBookAnalyzerService } from '../../services/market-data/order-book-analyzer';
import { protectedProcedure, router } from '../../trpc';
import { readLatestBtcKlines } from './btc-klines';
import { logApiTable, marked, signedPercent } from './log';

const EXTREME_FUNDING_THRESHOLD = 0.001;
const INDICATOR_HISTORY_DAYS = 31;
const BTC_TREND_KLINES = 50;
const ADX_MIN_KLINES = 50;
const CHOPPY_BELOW_ADX = 20;
const LISTED_POINTS = 24;
const MILLION = 1_000_000;

interface AccountRatio {
  longAccount: number;
  shortAccount: number;
  longShortRatio: number;
}

const fixedOrMissing = (value: number | null): string => value?.toFixed(2) ?? 'N/A';

const inMillions = (volume: number): string => `$${(volume / MILLION).toFixed(2)}M`;

const describeRatio = (latest: AccountRatio | undefined): string =>
  latest ? `${(latest.longAccount * 100).toFixed(1)}% / ${(latest.shortAccount * 100).toFixed(1)}%` : 'N/A';

const toRatio = (latest: AccountRatio | undefined): { longAccount: number; shortAccount: number; ratio: number } | null =>
  latest ? { longAccount: latest.longAccount, shortAccount: latest.shortAccount, ratio: latest.longShortRatio } : null;

export const marketIndicatorsRouter = router({
  getBtcTrendStatus: protectedProcedure
    .input(z.object({ interval: z.string().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const interval = input?.interval ?? '4h';
      const btcKlines = await readLatestBtcKlines(ctx.db, { interval, limit: BTC_TREND_KLINES });
      const trendInfo = await getBtcTrendEmaInfoWithHistory(btcKlines);
      logApiTable('getBtcTrendStatus', [
        ['Interval', interval],
        ['Trend', marked(trendInfo.trend)],
        ['EMA21 Filter', `canLong: ${trendInfo.canLong}, canShort: ${trendInfo.canShort}`],
        ['History Points', trendInfo.history.length],
      ]);

      return trendInfo;
    }),

  getBatchFundingRates: protectedProcedure
    .input(
      z.object({
        symbols: z.array(z.string()).max(AUTO_TRADING_CONFIG.TARGET_COUNT.MAX * AUTO_TRADING_CONFIG.SYMBOL_FETCH_MULTIPLIER),
      })
    )
    .query(async ({ input }) => {
      const futuresService = getBinanceFuturesDataService();
      const allMarkPrices = await futuresService.getAllMarkPrices();

      const results = input.symbols.map((symbol) => {
        const info = allMarkPrices.find((p) => p.symbol === symbol);
        const rate = info?.lastFundingRate === undefined ? null : info.lastFundingRate / 100;
        const isExtreme = rate !== null && Math.abs(rate) >= EXTREME_FUNDING_THRESHOLD;

        return {
          symbol,
          rate,
          isExtreme,
          blocksLong: isExtreme && rate > 0,
          blocksShort: isExtreme && rate < 0,
        };
      });

      const extremeCount = results.filter((r) => r.isExtreme).length;
      logApiTable('getBatchFundingRates', [
        ['Symbols', input.symbols.length],
        ['Total Fetched', `✓ ${results.length}`],
        ['Extreme Rates', extremeCount > 0 ? `! ${extremeCount}` : String(extremeCount)],
      ]);

      return results;
    }),

  getFearGreedIndex: protectedProcedure.query(async () => {
    const service = getFearGreedDataService();
    const result = await service.getFearGreedIndex();
    if (result.current) {
      logApiTable('getFearGreedIndex', [
        ['Value', result.current.value],
        ['Classification', result.current.valueClassification],
      ]);
    }
    return result;
  }),

  getBtcDominance: protectedProcedure.query(async () => {
    const service = getBTCDominanceDataService();
    const result = await service.getBTCDominanceResult();
    logApiTable('getBtcDominance', [
      ['Current', result.current === null ? 'N/A' : `${result.current.toFixed(2)}%`],
      ['Change 24h', result.change24h === null ? 'N/A' : signedPercent(result.change24h)],
      ['Trend', marked(result.trend)],
    ]);
    return result;
  }),

  getAltcoinSeasonIndex: protectedProcedure.query(async () => {
    const service = getAltcoinSeasonIndexService();
    const historyService = getIndicatorHistoryService();
    const result = await service.getAltcoinSeasonIndex();
    const history = await historyService.getIndicatorHistory('ALTCOIN_SEASON', INDICATOR_HISTORY_DAYS);

    logApiTable('getAltcoinSeasonIndex', [
      ['Season', marked(result.seasonType, '~')],
      ['Index', `${result.altSeasonIndex.toFixed(1)}%`],
      ['Alts > BTC', `${result.altsOutperformingBtc}/${result.totalAltsAnalyzed}`],
      ['BTC 24h', signedPercent(result.btcPerformance24h)],
      ['Avg Alt 24h', signedPercent(result.avgAltPerformance24h)],
      ['History Points', history.history.length.toString()],
    ]);

    return {
      ...result,
      history: history.history,
      change24h: history.change24h,
    };
  }),

  getBtcAdxTrendStrength: protectedProcedure
    .input(z.object({ interval: z.string().default('12h') }))
    .query(async ({ input, ctx }) => {
      const historyService = getIndicatorHistoryService();
      const history = await historyService.getIndicatorHistory('ADX', INDICATOR_HISTORY_DAYS);

      const btcKlines = await readLatestBtcKlines(ctx.db, { interval: input.interval, limit: 100 });

      if (btcKlines.length < ADX_MIN_KLINES) {
        return {
          adx: null,
          plusDI: null,
          minusDI: null,
          isStrongTrend: false,
          isBullish: false,
          isBearish: false,
          isChoppy: true,
          reason: 'Insufficient data',
          history: history.history,
          change24h: history.change24h,
        };
      }

      const adxResult = await checkAdxCondition(btcKlines, 'LONG');
      const isChoppy = adxResult.adx !== null && adxResult.adx < CHOPPY_BELOW_ADX;

      logApiTable('getBtcAdxTrendStrength', [
        ['ADX', fixedOrMissing(adxResult.adx)],
        ['+DI', fixedOrMissing(adxResult.plusDI)],
        ['-DI', fixedOrMissing(adxResult.minusDI)],
        ['Strong Trend', adxResult.isStrongTrend ? '✓' : '✗'],
        ['Choppy', isChoppy ? '! Yes' : 'No'],
        ['History Points', history.history.length.toString()],
      ]);

      return {
        adx: adxResult.adx,
        plusDI: adxResult.plusDI,
        minusDI: adxResult.minusDI,
        isStrongTrend: adxResult.isStrongTrend,
        isBullish: adxResult.isBullish,
        isBearish: adxResult.isBearish,
        isChoppy,
        reason: adxResult.reason,
        history: history.history,
        change24h: history.change24h,
      };
    }),

  getOrderBookAnalysis: protectedProcedure
    .input(z.object({
      symbol: z.string().default('BTCUSDT'),
      marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
    }))
    .query(async ({ input }) => {
      const service = getOrderBookAnalyzerService();
      const result = await service.getOrderBookAnalysis(input.symbol, input.marketType);

      logApiTable('getOrderBookAnalysis', [
        ['Symbol', result.symbol],
        ['Pressure', marked(result.pressure)],
        ['Imbalance', result.imbalanceRatio.toFixed(2)],
        ['Bid Volume', inMillions(result.bidVolume)],
        ['Ask Volume', inMillions(result.askVolume)],
        ['Spread', `${result.spreadPercent.toFixed(4)}%`],
        ['Bid Walls', result.bidWalls.length.toString()],
        ['Ask Walls', result.askWalls.length.toString()],
      ]);

      return result;
    }),

  getOpenInterest: protectedProcedure
    .input(z.object({ symbol: z.string().default('BTCUSDT') }))
    .query(async ({ input }) => {
      const service = getBinanceFuturesDataService();
      const current = await service.getCurrentOpenInterest(input.symbol);
      const history = await service.getOpenInterest(input.symbol);

      const [oldest] = history;
      const change24h = current && oldest ? ((current.openInterest - oldest.value) / oldest.value) * 100 : null;

      logApiTable('getOpenInterest', [
        ['Symbol', input.symbol],
        ['Current OI', current ? `${(current.openInterest / 1000).toFixed(2)}K` : 'N/A'],
        ['Change 24h', change24h === null ? 'N/A' : signedPercent(change24h)],
      ]);

      return {
        symbol: input.symbol,
        current: current?.openInterest ?? null,
        change24h,
        history: history.slice(-LISTED_POINTS),
      };
    }),

  getLongShortRatio: protectedProcedure
    .input(z.object({
      symbol: z.string().default('BTCUSDT'),
      period: z.enum(['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d']).default('1h'),
    }))
    .query(async ({ input }) => {
      const service = getBinanceFuturesDataService();
      const [globalRatio, topTraderRatio] = await Promise.all([
        service.getLongShortRatio(input.symbol, input.period),
        service.getTopTraderLongShortRatio(input.symbol, input.period),
      ]);

      const latestGlobal = globalRatio.at(-1);
      const latestTopTrader = topTraderRatio.at(-1);

      logApiTable('getLongShortRatio', [
        ['Symbol', input.symbol],
        ['Period', input.period],
        ['Global L/S', describeRatio(latestGlobal)],
        ['Top Traders L/S', describeRatio(latestTopTrader)],
      ]);

      return {
        symbol: input.symbol,
        period: input.period,
        global: toRatio(latestGlobal),
        topTraders: toRatio(latestTopTrader),
        globalHistory: globalRatio.slice(-LISTED_POINTS),
        topTraderHistory: topTraderRatio.slice(-LISTED_POINTS),
      };
    }),

  getMvrvRatio: protectedProcedure.query(async () => {
    const service = getOnChainDataService();
    const result = await service.getOnChainMetrics();
    logApiTable('getMvrvRatio', [
      ['Current', fixedOrMissing(result.mvrv.current)],
      ['History Points', result.mvrv.history.length.toString()],
    ]);
    return result.mvrv;
  }),

  getBtcProductionCost: protectedProcedure.query(async () => {
    const service = getOnChainDataService();
    const result = await service.getOnChainMetrics();
    logApiTable('getBtcProductionCost', [
      ['Cost', result.productionCost.currentCost !== null ? `$${result.productionCost.currentCost.toFixed(0)}` : 'N/A'],
      ['Price', result.productionCost.currentPrice !== null ? `$${result.productionCost.currentPrice.toFixed(0)}` : 'N/A'],
      ['History Points', result.productionCost.history.length.toString()],
    ]);
    return result.productionCost;
  }),
});
