import { calculateDrawdownPercent, calculateRiskToStop } from '@marketmind/risk';
import type {
  BacktestConfig,
  BacktestMetrics,
  BacktestResult,
  Interval,
  Kline,
  TradingSetup,
} from '@marketmind/types';
import type { PineStrategy } from '../pine/types';
import { getDefaultFee, FILTER_DEFAULTS } from '@marketmind/types';
import { PineIndicatorService } from '../pine/PineIndicatorService';
import { TRPCError } from '@trpc/server';
import { BACKTEST_DEFAULTS, BACKTEST_ENGINE } from '../../constants';
import { generateEntityId } from '../../utils/id';
import { PineStrategyLoader } from '../pine/PineStrategyLoader';
import { STRATEGY_DIRS } from '../../utils/runtime-dirs';
import { SetupDetectionService } from '../setup-detection/SetupDetectionService';
import { getHigherTimeframe, getOneStepAboveTimeframe } from '../../utils/filters';
import { applyFilterDefaults } from '../../utils/filters/filter-registry';
import type { BacktestProgressReporter } from './BacktestProgressReporter';
import { ExitManager } from './ExitManager';
import { FilterManager } from './FilterManager';
import { getIntervalMs, fetchKlinesFromDbWithBackfill } from './kline-fetcher';
import { calculateBacktestMetrics } from './metrics-calculator';
import { TradeExecutor, type TradeResult } from './TradeExecutor';


export class BacktestEngine {
  async run(
    config: BacktestConfig,
    klines?: Kline[],
    reporter?: BacktestProgressReporter,
  ): Promise<BacktestResult> {
    const backtestId = generateEntityId();
    const startTime = Date.now();

    try {
      console.log('[Backtest] Starting backtest', backtestId, 'for', config.symbol, config.interval);
      console.log('[Backtest] Date range:', config.startDate, 'to', config.endDate);

      reporter?.setPhase('fetchingKlines', 1);
      const historicalKlines = await this.fetchKlines(config, klines);
      reporter?.tick(1);
      const { setupDetectionService, loadedStrategies, strategyMap } = await this.initializeStrategies(config, historicalKlines);
      const effectiveConfig = this.buildEffectiveConfig(config, loadedStrategies);


      const resolvedDirectionMode = effectiveConfig.directionMode
        ?? (effectiveConfig.onlyLong ? 'long_only' as const : undefined);

      const filterManager = new FilterManager({
        ...effectiveConfig,
        directionMode: resolvedDirectionMode,
      });

      await filterManager.initialize(
        historicalKlines,
        config.startDate,
        config.endDate,
        config.symbol
      );

      let stochasticHtfKlines: Kline[] = [];
      if (effectiveConfig.useStochasticHtfFilter || effectiveConfig.useStochasticRecoveryHtfFilter) {
        const htfInterval = getOneStepAboveTimeframe(config.interval);
        if (htfInterval) {
          const marketType = config.marketType ?? 'FUTURES';
          const intervalMs = getIntervalMs(config.interval);
          const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * intervalMs;
          const startTime = new Date(new Date(config.startDate).getTime() - warmupMs);
          const endTime = new Date(config.endDate);
          stochasticHtfKlines = await fetchKlinesFromDbWithBackfill(
            config.symbol,
            htfInterval,
            marketType,
            startTime,
            endTime,
            config.exchange
          );
          console.log(`[Backtest] Fetched ${stochasticHtfKlines.length} HTF stochastic klines (${htfInterval}) for ${config.symbol}`);
        }
      }

      let mtfHtfKlines: Kline[] = [];
      let mtfHtfInterval: string | null = null;
      if (effectiveConfig.useMtfFilter) {
        mtfHtfInterval = getHigherTimeframe(config.interval);
        if (mtfHtfInterval) {
          const marketType = config.marketType ?? 'FUTURES';
          const intervalMs = getIntervalMs(config.interval);
          const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * intervalMs;
          const startTime = new Date(new Date(config.startDate).getTime() - warmupMs);
          const endTime = new Date(config.endDate);
          mtfHtfKlines = await fetchKlinesFromDbWithBackfill(
            config.symbol,
            mtfHtfInterval as Interval,
            marketType,
            startTime,
            endTime,
            config.exchange
          );
          console.log(`[Backtest] Fetched ${mtfHtfKlines.length} MTF HTF klines (${mtfHtfInterval}) for ${config.symbol}`);
        }
      }

      const tradeExecutor = new TradeExecutor({
        commission: effectiveConfig.commission,
        marketType: config.marketType,
        minProfitPercent: effectiveConfig.minProfitPercent,
        minRiskRewardRatio: effectiveConfig.minRiskRewardRatio,
        minRiskRewardRatioLong: effectiveConfig.minRiskRewardRatioLong,
        minRiskRewardRatioShort: effectiveConfig.minRiskRewardRatioShort,
        stopLossPercent: effectiveConfig.stopLossPercent,
        takeProfitPercent: effectiveConfig.takeProfitPercent,
        tpCalculationMode: effectiveConfig.tpCalculationMode,
        fibonacciTargetLevel: effectiveConfig.fibonacciTargetLevel,
        fibonacciTargetLevelLong: effectiveConfig.fibonacciTargetLevelLong,
        fibonacciTargetLevelShort: effectiveConfig.fibonacciTargetLevelShort,
      });

      const exitManager = new ExitManager({
        slippagePercent: effectiveConfig.slippagePercent,
        marketType: config.marketType,
        useBnbDiscount: config.useBnbDiscount,
      });

      reporter?.setPhase('detectingSetups', 1);
      const { detectedSetups, exitSignalsMap } = await this.detectSetupsWithExitSignals(
        setupDetectionService,
        historicalKlines,
        loadedStrategies,
        effectiveConfig.trendFilterPeriod
      );
      reporter?.tick(1);

      const tradableSetups = await this.filterSetups(
        detectedSetups,
        historicalKlines,
        config,
        effectiveConfig,
        loadedStrategies
      );

      reporter?.setPhase('simulating', tradableSetups.length);
      const { trades, equity, maxDrawdown, equityCurve } = await this.executeBacktest(
        tradableSetups,
        historicalKlines,
        config,
        effectiveConfig,
        strategyMap,
        filterManager,
        tradeExecutor,
        exitManager,
        exitSignalsMap,
        stochasticHtfKlines,
        mtfHtfKlines,
        mtfHtfInterval,
        reporter
      );

      reporter?.setPhase('computingMetrics', 1);
      const metrics = calculateBacktestMetrics(trades, config.initialCapital, maxDrawdown);
      reporter?.tick(1);

      const endTime = Date.now();
      const duration = endTime - startTime;

      this.logResults(filterManager, trades, metrics, duration, equity);

      return {
        id: backtestId,
        config,
        trades,
        metrics,
        equityCurve,
        startTime: new Date(startTime).toISOString(),
        endTime: new Date(endTime).toISOString(),
        duration,
        status: 'COMPLETED',
        setupDetections: detectedSetups,
        klines: historicalKlines,
      };
    } catch (error) {
      console.error('[Backtest] Error during backtest:', error);
      console.error('[Backtest] Stack trace:', error instanceof Error ? error.stack : 'N/A');

      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Backtest failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        cause: error,
      });
    }
  }

  private async fetchKlines(config: BacktestConfig, klines?: Kline[]): Promise<Kline[]> {
    if (klines && klines.length > 0) {
      console.log('[Backtest] Using pre-fetched klines:', klines.length);
      return klines;
    }

    const marketType = config.marketType ?? 'FUTURES';
    const intervalMs = getIntervalMs(config.interval);
    const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * intervalMs;
    const startTime = new Date(new Date(config.startDate).getTime() - warmupMs);
    const endTime = new Date(config.endDate);

    console.log('[Backtest] Including warmup period for EMA200:', startTime.toISOString(), 'to', config.startDate);

    const historicalKlines = await fetchKlinesFromDbWithBackfill(
      config.symbol,
      config.interval as Interval,
      marketType,
      startTime,
      endTime,
      config.exchange
    );

    const startTimestamp = new Date(config.startDate).getTime();
    const warmupBarsFetched = historicalKlines.filter(k => k.openTime < startTimestamp).length;

    console.log('[Backtest] Fetched', historicalKlines.length, 'klines (', warmupBarsFetched, 'warmup bars for EMA200)');

    if (historicalKlines.length === 0) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'No historical data available for the specified period',
      });
    }

    console.log('[Backtest] Sample kline:', historicalKlines[0]);
    return historicalKlines;
  }

  private async initializeStrategies(config: BacktestConfig, _historicalKlines: Kline[]) {
    const setupsToEnable = config.setupTypes?.length ? config.setupTypes : [];

    console.log('[Backtest] Dynamic setups:', setupsToEnable);
    if (config.maxFibonacciEntryProgressPercentLong !== undefined || config.maxFibonacciEntryProgressPercentShort !== undefined) {
      console.log(`[Backtest] Max Fibonacci entry progress: LONG=${config.maxFibonacciEntryProgressPercentLong}% SHORT=${config.maxFibonacciEntryProgressPercentShort}%`);
    }

    const loadedStrategies: PineStrategy[] = [];
    const strategyMap = new Map<string, PineStrategy>();

    if (setupsToEnable.length > 0) {
      const strategyDirs = config.pineStrategiesDir ? [config.pineStrategiesDir] : STRATEGY_DIRS;
      const pineLoader = new PineStrategyLoader(strategyDirs);
      const allPineStrategies = await pineLoader.loadAll();

      for (const pineStrategy of allPineStrategies) {
        if (setupsToEnable.includes(pineStrategy.metadata.id)) {
          loadedStrategies.push(pineStrategy);
          strategyMap.set(pineStrategy.metadata.id, pineStrategy);
          console.log(`[Backtest] Loaded Pine strategy: ${pineStrategy.metadata.id}`);
        }
      }
    }

    // Pre-load HTF klines for any strategy that declares `@requires-tf`.
    // Union all unique higher-timeframes across enabled strategies, fetch
    // each once, and pass via `secondaryKlines` so PineStrategyRunner can
    // route them into PineMarketProvider. Without this, a multi-TF
    // strategy's `request.security(...)` call would either fail (with
    // the explicit "no klines registered" error) or hit our DB on every
    // bar (catastrophically slow). One pre-load = one DB round-trip per
    // (symbol, HTF) pair for the entire backtest.
    const requiredTfs = new Set<string>();
    for (const s of loadedStrategies) {
      for (const tf of s.metadata.requiresTimeframes ?? []) requiredTfs.add(tf);
    }
    const secondaryKlines: Record<string, Kline[]> = {};
    if (requiredTfs.size > 0) {
      const marketType = config.marketType ?? 'FUTURES';
      const intervalMs = getIntervalMs(config.interval);
      const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * intervalMs;
      const htfStartTime = new Date(new Date(config.startDate).getTime() - warmupMs);
      const htfEndTime = new Date(config.endDate);
      for (const tf of requiredTfs) {
        const klines = await fetchKlinesFromDbWithBackfill(
          config.symbol,
          tf as Interval,
          marketType,
          htfStartTime,
          htfEndTime,
          config.exchange,
        );
        secondaryKlines[tf] = klines;
        console.log(`[Backtest] Pre-loaded ${klines.length} klines for HTF=${tf}`);
      }
    }

    const setupDetectionService = new SetupDetectionService({
      maxFibonacciEntryProgressPercentLong: config.maxFibonacciEntryProgressPercentLong,
      maxFibonacciEntryProgressPercentShort: config.maxFibonacciEntryProgressPercentShort,
      fibonacciSwingRange: config.fibonacciSwingRange,
      initialStopMode: config.initialStopMode,
      strategyParams: config.strategyParams,
      primaryTimeframe: config.interval,
      ...(requiredTfs.size > 0 ? { secondaryKlines } : {}),
    });

    for (const s of loadedStrategies) {
      setupDetectionService.loadPineStrategy(s);
    }

    return { setupDetectionService, loadedStrategies, strategyMap };
  }

  private buildEffectiveConfig(config: BacktestConfig, _loadedStrategies: PineStrategy[]): BacktestConfig {
    const isFutures = config.marketType === 'FUTURES';
    return {
      ...applyFilterDefaults(
        config as unknown as Record<string, unknown>,
        FILTER_DEFAULTS,
      ) as unknown as BacktestConfig,
      useAlgorithmicLevels: config.useAlgorithmicLevels ?? true,
      commission: config.commission ?? getDefaultFee(config.marketType ?? 'FUTURES'),
      useFundingFilter: config.useFundingFilter ?? (isFutures && FILTER_DEFAULTS.useFundingFilter),
      minRiskRewardRatio: config.minRiskRewardRatio ?? BACKTEST_DEFAULTS.MIN_RISK_REWARD_RATIO,
      minRiskRewardRatioLong: config.minRiskRewardRatioLong ?? FILTER_DEFAULTS.minRiskRewardRatioLong,
      minRiskRewardRatioShort: config.minRiskRewardRatioShort ?? FILTER_DEFAULTS.minRiskRewardRatioShort,
      positionSizePercent: config.positionSizePercent ?? FILTER_DEFAULTS.positionSizePercent,
      useCooldown: config.useCooldown ?? FILTER_DEFAULTS.useCooldown,
      cooldownMinutes: config.cooldownMinutes ?? FILTER_DEFAULTS.cooldownMinutes,
      leverage: config.leverage ?? 1,
      tpCalculationMode: config.tpCalculationMode ?? 'default',
      fibonacciTargetLevel: config.fibonacciTargetLevel ?? 'auto',
    };
  }

  private async detectSetupsWithExitSignals(
    setupDetectionService: SetupDetectionService,
    historicalKlines: Kline[],
    loadedStrategies: PineStrategy[],
    trendFilterPeriod?: number
  ): Promise<{ detectedSetups: TradingSetup[]; exitSignalsMap: Map<string, (number | null)[]> }> {
    try {
      const warmupPeriod = this.calculateWarmupPeriod(loadedStrategies, trendFilterPeriod);
      const startIndex = warmupPeriod;
      const endIndex = historicalKlines.length - 1;

      console.log(`[Backtest] Scanning from index ${startIndex} to ${endIndex} (${endIndex - startIndex + 1} candles)`);

      const { setups: detectedSetups, exitSignalsMap } = await setupDetectionService.detectSetupsWithExitSignals(
        historicalKlines,
        startIndex,
        endIndex
      );

      console.log('[Backtest] Detected', detectedSetups.length, 'setups');

      if (detectedSetups.length > 0) {
        const setupTypes = detectedSetups.reduce((acc: Record<string, number>, s: TradingSetup) => {
          acc[s.type] = (acc[s.type] ?? 0) + 1;
          return acc;
        }, {});
        console.log('[Backtest] Setup breakdown:', setupTypes);
      }

      return { detectedSetups, exitSignalsMap };
    } catch (error) {
      console.error('[Backtest] Error detecting setups:', error);
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Setup detection failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        cause: error,
      });
    }
  }

  private async filterSetups(
    detectedSetups: TradingSetup[],
    _historicalKlines: Kline[],
    config: BacktestConfig,
    effectiveConfig: BacktestConfig,
    _loadedStrategies: PineStrategy[]
  ): Promise<TradingSetup[]> {
    const userStartTimestamp = new Date(config.startDate).getTime();
    const setupsInRange = detectedSetups.filter((s) => s.openTime >= userStartTimestamp);

    if (detectedSetups.length > setupsInRange.length) {
      console.log(`[Backtest] Excluded ${detectedSetups.length - setupsInRange.length} setups before startDate (warmup period)`);
    }

    const tradableSetups = effectiveConfig.minConfidence && effectiveConfig.minConfidence > 0
      ? setupsInRange.filter((s: TradingSetup) => s.confidence >= effectiveConfig.minConfidence!)
      : setupsInRange;

    console.log('[Backtest] Filtered to', tradableSetups.length, 'tradable setups by confidence', effectiveConfig.minConfidence ? `(min: ${effectiveConfig.minConfidence}%)` : '(no filter)');

    return tradableSetups;
  }

  private async executeBacktest(
    tradableSetups: TradingSetup[],
    historicalKlines: Kline[],
    config: BacktestConfig,
    effectiveConfig: BacktestConfig,
    _strategyMap: Map<string, PineStrategy>,
    filterManager: FilterManager,
    tradeExecutor: TradeExecutor,
    exitManager: ExitManager,
    exitSignalsMap: Map<string, (number | null)[]>,
    stochasticHtfKlines: Kline[] = [],
    mtfHtfKlines: Kline[] = [],
    mtfHtfInterval: string | null = null,
    reporter?: BacktestProgressReporter
  ): Promise<{ trades: TradeResult[]; equity: number; maxDrawdown: number; equityCurve: BacktestResult["equityCurve"] }> {
    const trades: TradeResult[] = [];
    let equity = config.initialCapital;
    let peakEquity = config.initialCapital;
    let maxDrawdown = 0;

    const equityCurve: BacktestResult["equityCurve"] = [{
      time: config.startDate,
      equity: config.initialCapital,
      drawdown: 0,
      drawdownPercent: 0,
    }];

    const klineMap = new Map(historicalKlines.map((k) => [k.openTime, k]));
    const klineIndexMap = new Map(historicalKlines.map((k: Kline, i: number) => [k.openTime, i]));
    const sortedSetups = tradableSetups.sort((a: TradingSetup, b: TradingSetup) => a.openTime - b.openTime);
    const openPositions: Array<{ exitTime: number; positionValue: number }> = [];

    let processedSetups = 0;
    for (const setup of sortedSetups) {
      processedSetups += 1;
      reporter?.tick(processedSetups);

      openPositions.splice(0, openPositions.length,
        ...openPositions.filter(p => p.exitTime > setup.openTime)
      );

      if (!filterManager.checkMaxPositions(openPositions, setup.openTime)) continue;
      if (!filterManager.checkDailyLossLimit(setup.openTime)) continue;
      if (!filterManager.checkCooldown(setup.type, config.symbol, config.interval, setup.openTime)) continue;
      if (!filterManager.checkDirection(setup.direction)) continue;

      const setupIndex = klineIndexMap.get(setup.openTime) ?? -1;

      if (!(await filterManager.runRegisteredFilters(historicalKlines, setupIndex, setup.direction, setup.type))) continue;
      if (!(await filterManager.checkStochasticHtfFilter(stochasticHtfKlines, setup.openTime, setup.direction, trades.length))) continue;
      if (!(await filterManager.checkStochasticRecoveryHtfFilter(stochasticHtfKlines, setup.openTime, setup.direction, trades.length))) continue;
      if (!(await filterManager.checkMtfFilter(mtfHtfKlines, setup.direction, mtfHtfInterval, trades.length)).passed) continue;

      const entryKline = klineMap.get(setup.openTime);
      if (!entryKline) {
        console.warn('[Backtest] Entry kline not found for setup', setup.id, 'at', setup.openTime);
        filterManager.incrementKlineNotFound();
        continue;
      }

      const entryResult = tradeExecutor.resolveEntryPrice(setup, entryKline, historicalKlines, setupIndex, trades.length);
      if (entryResult.skipped === 'limitExpired') {
        filterManager.incrementLimitExpired();
        continue;
      }

      const { entryPrice, actualEntryKlineIndex } = entryResult;

      const shouldUseTrendFilter = effectiveConfig.useTrendFilter === true;

      if (!(await filterManager.checkTrendFilter(historicalKlines, setupIndex, setup.direction, shouldUseTrendFilter, trades.length))) continue;
      if (!filterManager.checkFvgFilter(historicalKlines, setupIndex, entryPrice, setup.direction, trades.length)) continue;

      const { stopLoss, takeProfit } = tradeExecutor.resolveStopLossAndTakeProfit(setup, entryPrice, trades.length);

      const { positionSize: rawPositionSize } = tradeExecutor.calculatePositionSize(
        equity,
        entryPrice,
        stopLoss,
        trades,
        trades.length
      );

      const volatilityAdjusted = await tradeExecutor.applyVolatilityAdjustment(
        rawPositionSize,
        entryPrice,
        historicalKlines,
        setupIndex,
        trades.length
      );
      const positionSize = volatilityAdjusted.positionSize;
      const positionValue = volatilityAdjusted.positionValue;

      const currentExposure = openPositions.reduce((sum, p) => sum + p.positionValue, 0);
      if (!filterManager.checkMaxExposure(currentExposure, positionValue, equity)) continue;

      const risk = stopLoss ? calculateRiskToStop({ side: setup.direction, positions: [{ entryPrice, quantity: positionSize, stopLoss }] }) : 0;
      if (!filterManager.checkDailyLossLimit(setup.openTime, { risk, initialCapital: config.initialCapital })) continue;

      if (!tradeExecutor.checkMinNotional(positionValue)) {
        filterManager.incrementMinNotional();
        continue;
      }

      if (!tradeExecutor.checkMinProfit(entryPrice, takeProfit, setup.direction, effectiveConfig.minProfitPercent, effectiveConfig.commission ?? getDefaultFee(config.marketType ?? 'FUTURES'))) {
        filterManager.incrementMinProfit();
        continue;
      }

      if (!tradeExecutor.checkRiskReward(entryPrice, stopLoss, takeProfit, setup.direction, trades.length)) {
        filterManager.incrementRiskReward();
        continue;
      }

      const exitSignals = exitSignalsMap.get(setup.type);

      const exitResult = exitManager.findExit(
        setup,
        historicalKlines,
        actualEntryKlineIndex,
        stopLoss,
        takeProfit,
        exitSignals
      );

      if (!exitResult) continue;

      const actualEntryKline = historicalKlines[actualEntryKlineIndex];
      const actualEntryTime = actualEntryKline?.openTime ?? setup.openTime;

      const trade = tradeExecutor.createTrade(
        setup,
        actualEntryTime,
        entryPrice,
        exitResult.exitTime,
        exitResult.exitPrice,
        positionSize,
        stopLoss,
        takeProfit,
        exitResult.exitReason
      );

      trades.push(trade);
      equity += trade.netPnl;

      if (equity > peakEquity) peakEquity = equity;

      const currentDrawdown = peakEquity - equity;
      const currentDrawdownPercent = calculateDrawdownPercent(peakEquity, equity);

      if (currentDrawdown > maxDrawdown) maxDrawdown = currentDrawdown;

      filterManager.startCooldown(setup.type, config.symbol, config.interval, new Date(exitResult.exitTime).getTime());
      filterManager.updateDailyPnl(trade.netPnl, config.initialCapital);

      openPositions.push({
        exitTime: new Date(exitResult.exitTime).getTime(),
        positionValue,
      });

      equityCurve.push({
        time: exitResult.exitTime,
        equity,
        drawdown: currentDrawdown,
        drawdownPercent: currentDrawdownPercent,
      });
    }

    return { trades, equity, maxDrawdown, equityCurve };
  }

  private logResults(
    filterManager: FilterManager,
    trades: TradeResult[],
    metrics: BacktestMetrics,
    duration: number,
    equity: number
  ): void {
    const skipStats = filterManager.getSkipStats();

    console.log('[Backtest] Completed in', (duration / 1000).toFixed(2), 'seconds');
    console.log('[Backtest] Skip reasons:', {
      ...skipStats,
      total: filterManager.getTotalSkipped(),
    });
    console.log('[Backtest] Results:', {
      trades: trades.length,
      winRate: `${metrics.winRate.toFixed(2)}%`,
      totalPnl: `${metrics.totalPnl.toFixed(2)} USDT (${metrics.totalPnlPercent.toFixed(2)}%)`,
      finalEquity: `${equity.toFixed(2)} USDT`,
      maxDrawdown: `${metrics.maxDrawdown.toFixed(2)} USDT (${metrics.maxDrawdownPercent.toFixed(2)}%)`,
      profitFactor: metrics.profitFactor.toFixed(2),
    });
  }

  async runBatch(
    configs: BacktestConfig[],
    klines: Kline[]
  ): Promise<Array<{ config: BacktestConfig; result: BacktestResult }>> {
    if (configs.length === 0) return [];

    const baseConfig = configs[0]!;
    const historicalKlines = klines;

    const { setupDetectionService, loadedStrategies, strategyMap } = await this.initializeStrategies(baseConfig, historicalKlines);
    const baseEffective = this.buildEffectiveConfig(baseConfig, loadedStrategies);

    const { detectedSetups, exitSignalsMap } = await this.detectSetupsWithExitSignals(
      setupDetectionService,
      historicalKlines,
      loadedStrategies,
      baseEffective.trendFilterPeriod
    );

    const baseFilteredSetups = await this.filterSetups(
      detectedSetups,
      historicalKlines,
      baseConfig,
      baseEffective,
      loadedStrategies
    );

    const emaTrendPeriod = baseEffective.trendFilterPeriod ?? 21;
    const pineService = new PineIndicatorService();
    const emaTrend = (await pineService.compute('ema', klines, { period: emaTrendPeriod })).map(v => v ?? 0);

    const anyHtfStochastic = configs.some(c => c.useStochasticHtfFilter ?? c.useStochasticRecoveryHtfFilter);
    let batchStochasticHtfKlines: Kline[] = [];
    if (anyHtfStochastic) {
      const htfInterval = getOneStepAboveTimeframe(baseConfig.interval);
      if (htfInterval) {
        const marketType = baseConfig.marketType ?? 'FUTURES';
        const intervalMs = getIntervalMs(baseConfig.interval);
        const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * intervalMs;
        const startTime = new Date(new Date(baseConfig.startDate).getTime() - warmupMs);
        const endTime = new Date(baseConfig.endDate);
        batchStochasticHtfKlines = await fetchKlinesFromDbWithBackfill(
          baseConfig.symbol,
          htfInterval,
          marketType,
          startTime,
          endTime,
          baseConfig.exchange
        );
      }
    }

    const anyMtf = configs.some(c => c.useMtfFilter);
    let batchMtfHtfKlines: Kline[] = [];
    let batchMtfHtfInterval: string | null = null;
    if (anyMtf) {
      batchMtfHtfInterval = getHigherTimeframe(baseConfig.interval);
      if (batchMtfHtfInterval) {
        const marketType = baseConfig.marketType ?? 'FUTURES';
        const intervalMs = getIntervalMs(baseConfig.interval);
        const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * intervalMs;
        const startTime = new Date(new Date(baseConfig.startDate).getTime() - warmupMs);
        const endTime = new Date(baseConfig.endDate);
        batchMtfHtfKlines = await fetchKlinesFromDbWithBackfill(
          baseConfig.symbol,
          batchMtfHtfInterval as Interval,
          marketType,
          startTime,
          endTime,
          baseConfig.exchange
        );
      }
    }

    const results: Array<{ config: BacktestConfig; result: BacktestResult }> = [];

    for (const config of configs) {
      const backtestId = generateEntityId();
      const startTime = Date.now();

      try {
        const effectiveConfig = this.buildEffectiveConfig(config, loadedStrategies);

        const batchDirectionMode = effectiveConfig.directionMode
          ?? (effectiveConfig.onlyLong ? 'long_only' as const : undefined);

        const filterManager = new FilterManager({
          ...effectiveConfig,
          directionMode: batchDirectionMode,
        });
        filterManager.setEmaTrend(emaTrend);

        const tradeExecutor = new TradeExecutor({
          commission: effectiveConfig.commission,
          marketType: config.marketType,
          minProfitPercent: effectiveConfig.minProfitPercent,
          minRiskRewardRatio: effectiveConfig.minRiskRewardRatio,
          minRiskRewardRatioLong: effectiveConfig.minRiskRewardRatioLong,
          minRiskRewardRatioShort: effectiveConfig.minRiskRewardRatioShort,
          stopLossPercent: effectiveConfig.stopLossPercent,
          takeProfitPercent: effectiveConfig.takeProfitPercent,
          tpCalculationMode: effectiveConfig.tpCalculationMode,
          fibonacciTargetLevel: effectiveConfig.fibonacciTargetLevel,
          fibonacciTargetLevelLong: effectiveConfig.fibonacciTargetLevelLong,
          fibonacciTargetLevelShort: effectiveConfig.fibonacciTargetLevelShort,
        });

        const exitManager = new ExitManager({
          slippagePercent: effectiveConfig.slippagePercent,
          marketType: config.marketType,
          useBnbDiscount: config.useBnbDiscount,
        });

        const { trades, maxDrawdown, equityCurve } = await this.executeBacktest(
          baseFilteredSetups,
          historicalKlines,
          config,
          effectiveConfig,
          strategyMap,
          filterManager,
          tradeExecutor,
          exitManager,
          exitSignalsMap,
          batchStochasticHtfKlines,
          batchMtfHtfKlines,
          batchMtfHtfInterval
        );

        const metrics = calculateBacktestMetrics(trades, config.initialCapital, maxDrawdown);
        const endTime = Date.now();

        results.push({
          config,
          result: {
            id: backtestId,
            config,
            trades,
            metrics,
            equityCurve,
            startTime: new Date(startTime).toISOString(),
            endTime: new Date(endTime).toISOString(),
            duration: endTime - startTime,
            status: 'COMPLETED',
            setupDetections: detectedSetups,
            klines: historicalKlines,
          },
        });
      } catch (_error) {
        continue;
      }
    }

    return results;
  }

  private calculateWarmupPeriod(_strategies: PineStrategy[], trendFilterPeriod?: number): number {
    const MIN_WARMUP = 50;
    let maxPeriod = trendFilterPeriod ? Math.max(MIN_WARMUP, trendFilterPeriod) : MIN_WARMUP;

    for (const strategy of _strategies) {
      for (const [, paramDef] of Object.entries(strategy.metadata.parameters)) {
        if (typeof paramDef.default === 'number' && paramDef.default > maxPeriod) {
          maxPeriod = paramDef.default;
        }
      }
    }

    const warmupWithBuffer = Math.ceil(maxPeriod * 1.5);
    console.log(`[Backtest] Calculated warmup period: ${warmupWithBuffer} (max period: ${maxPeriod})`);

    return warmupWithBuffer;
  }
}
