import { calculateDrawdownPercent, calculateRiskToStop } from '@marketmind/risk';
import type { BacktestConfig, BacktestResult, Kline, MarketType, TradingSetup } from '@marketmind/types';
import type { EntryFilterSources } from '../filters';
import type { DetectedSetups } from '../setup-detection/SetupDetectionService';
import { backtestRulesOf, type BacktestRules } from './backtest-rules';
import type { BacktestProgressReporter } from './BacktestProgressReporter';
import type { EntryFilterCandles } from './entry-filter-candles';
import { ExitManager, type ExitResult } from './ExitManager';
import { FilterManager } from './FilterManager';
import { TradeExecutor, type TradeResult } from './TradeExecutor';

export interface SimulationInput {
  config: BacktestConfig;
  setups: TradingSetup[];
  klines: Kline[];
  exitSignalsMap: DetectedSetups['exitSignalsMap'];
  entryFilterCandles: EntryFilterCandles;
  reporter?: BacktestProgressReporter;
}

export interface SimulationResult {
  trades: TradeResult[];
  equity: number;
  maxDrawdown: number;
  equityCurve: BacktestResult['equityCurve'];
  skipped: Record<string, number>;
}

interface OpenPosition {
  exitTime: number;
  positionValue: number;
}

interface Entry {
  setup: TradingSetup;
  klineIndex: number;
  price: number;
  stopLoss: number | undefined;
  takeProfit: number | undefined;
  quantity: number;
  value: number;
}

export class BacktestSimulation {
  private readonly rules: BacktestRules;
  private readonly marketType: MarketType;
  private readonly filterManager: FilterManager;
  private readonly tradeExecutor: TradeExecutor;
  private readonly exitManager: ExitManager;
  private readonly entryFilterSources: EntryFilterSources;
  private readonly indexByOpenTime: Map<number, number>;
  private readonly trades: TradeResult[] = [];
  private readonly equityCurve: BacktestResult['equityCurve'];
  private openPositions: OpenPosition[] = [];
  private equity: number;
  private peakEquity: number;
  private maxDrawdown = 0;

  constructor(private readonly input: SimulationInput) {
    const { config, klines, entryFilterCandles } = input;
    const { symbol, interval, initialCapital, startDate } = config;
    this.rules = backtestRulesOf(config);
    this.marketType = config.marketType ?? 'FUTURES';
    this.filterManager = new FilterManager({
      ...this.rules,
      directionMode: this.rules.directionMode ?? (this.rules.onlyLong ? 'long_only' : undefined),
    });
    this.tradeExecutor = new TradeExecutor({
      commission: this.rules.commission,
      positionSizePercent: this.rules.positionSizePercent,
      minProfitPercent: this.rules.minProfitPercent,
      minRiskRewardRatio: this.rules.minRiskRewardRatio,
      minRiskRewardRatioLong: this.rules.minRiskRewardRatioLong,
      minRiskRewardRatioShort: this.rules.minRiskRewardRatioShort,
      useAlgorithmicLevels: this.rules.useAlgorithmicLevels,
      stopLossPercent: this.rules.stopLossPercent,
      takeProfitPercent: this.rules.takeProfitPercent,
      tpCalculationMode: this.rules.tpCalculationMode,
      fibonacciTargetLevel: this.rules.fibonacciTargetLevel,
      fibonacciTargetLevelLong: this.rules.fibonacciTargetLevelLong,
      fibonacciTargetLevelShort: this.rules.fibonacciTargetLevelShort,
    });
    this.exitManager = new ExitManager({ slippagePercent: this.rules.slippagePercent });
    this.entryFilterSources = entryFilterCandles.sourcesFor({ symbol, interval, marketType: this.marketType });
    this.indexByOpenTime = new Map(klines.map(({ openTime }, index) => [openTime, index]));
    this.equity = initialCapital;
    this.peakEquity = initialCapital;
    this.equityCurve = [{ time: startDate, equity: initialCapital, drawdown: 0, drawdownPercent: 0 }];
  }

  async run(): Promise<SimulationResult> {
    const { setups, reporter } = this.input;
    const byTime = [...setups].sort((a, b) => a.openTime - b.openTime);
    for (const [index, setup] of byTime.entries()) {
      reporter?.tick(index + 1);
      await this.simulateSetup(setup);
    }

    return {
      trades: this.trades,
      equity: this.equity,
      maxDrawdown: this.maxDrawdown,
      equityCurve: this.equityCurve,
      skipped: { ...this.filterManager.getSkipStats(), total: this.filterManager.getTotalSkipped() },
    };
  }

  private async simulateSetup(setup: TradingSetup): Promise<void> {
    this.openPositions = this.openPositions.filter(({ exitTime }) => exitTime > setup.openTime);
    if (!this.isTradingAllowed(setup)) return;

    const klineIndex = this.indexByOpenTime.get(setup.openTime) ?? -1;
    const entryKline = this.input.klines[klineIndex];
    if (!entryKline) {
      console.warn('[Backtest] Entry kline not found for setup', setup.id, 'at', setup.openTime);
      this.filterManager.incrementKlineNotFound();
      return;
    }

    const price = this.tradeExecutor.resolveEntryPrice(entryKline);
    if (!await this.passesEntryFilters(setup, klineIndex)) return;

    const entry = await this.sizeEntry(setup, klineIndex, price);
    if (!this.isWorthTaking(entry)) return;

    const exit = this.exitManager.findExit({
      direction: setup.direction,
      klines: this.input.klines,
      entryIndex: klineIndex,
      stopLoss: entry.stopLoss,
      takeProfit: entry.takeProfit,
      exitSignals: this.input.exitSignalsMap.get(setup.type),
    });
    if (exit) this.recordTrade(entry, exit);
  }

  private isTradingAllowed({ type, direction, openTime }: TradingSetup): boolean {
    const { symbol, interval } = this.input.config;
    return this.filterManager.checkMaxPositions(this.openPositions, openTime)
      && this.filterManager.checkDailyLossLimit(openTime)
      && this.filterManager.checkCooldown(type, symbol, interval, openTime)
      && this.filterManager.checkDirection(direction);
  }

  private passesEntryFilters({ direction, type }: TradingSetup, setupIndex: number): Promise<boolean> {
    const { config, klines } = this.input;
    return this.filterManager.checkEntryFilters({
      klines,
      setupIndex,
      direction,
      setupType: type,
      symbol: config.symbol,
      interval: config.interval,
      marketType: this.marketType,
      sources: this.entryFilterSources,
      tradesCount: this.trades.length,
    });
  }

  private async sizeEntry(setup: TradingSetup, klineIndex: number, price: number): Promise<Entry> {
    const tradesCount = this.trades.length;
    const { stopLoss, takeProfit } = this.tradeExecutor.resolveStopLossAndTakeProfit(setup, price, tradesCount);
    const planned = this.tradeExecutor.calculatePositionSize(this.equity, price);
    const adjusted = await this.tradeExecutor.applyVolatilityAdjustment(planned.positionSize, price, this.input.klines, klineIndex, tradesCount);
    return { setup, klineIndex, price, stopLoss, takeProfit, quantity: adjusted.positionSize, value: adjusted.positionValue };
  }

  private isWorthTaking({ setup: { direction, openTime }, price, stopLoss, takeProfit, quantity, value }: Entry): boolean {
    const exposure = this.openPositions.reduce((sum, { positionValue }) => sum + positionValue, 0);
    if (!this.filterManager.checkMaxExposure(exposure, value, this.equity)) return false;

    const risk = stopLoss ? calculateRiskToStop({ side: direction, positions: [{ entryPrice: price, quantity, stopLoss }] }) : 0;
    if (!this.filterManager.checkDailyLossLimit(openTime, { risk, initialCapital: this.input.config.initialCapital })) return false;

    if (!this.tradeExecutor.checkMinNotional(value)) {
      this.filterManager.incrementMinNotional();
      return false;
    }
    if (!this.tradeExecutor.checkMinProfit(price, takeProfit, direction, this.rules.minProfitPercent, this.rules.commission)) {
      this.filterManager.incrementMinProfit();
      return false;
    }
    if (!this.tradeExecutor.checkRiskReward(price, stopLoss, takeProfit, direction, this.trades.length)) {
      this.filterManager.incrementRiskReward();
      return false;
    }
    return true;
  }

  private recordTrade({ setup, price, quantity, value, stopLoss, takeProfit }: Entry, exit: ExitResult): void {
    const { symbol, interval, initialCapital } = this.input.config;
    const trade = this.tradeExecutor.createTrade({
      setup,
      actualEntryTime: setup.openTime,
      entryPrice: price,
      exitTime: exit.exitTime,
      exitPrice: exit.exitPrice,
      positionSize: quantity,
      stopLoss,
      takeProfit,
      exitReason: exit.exitReason,
    });
    const exitTime = new Date(exit.exitTime).getTime();

    this.trades.push(trade);
    this.equity += trade.netPnl;
    this.peakEquity = Math.max(this.peakEquity, this.equity);
    const drawdown = this.peakEquity - this.equity;
    this.maxDrawdown = Math.max(this.maxDrawdown, drawdown);

    this.filterManager.startCooldown(setup.type, symbol, interval, exitTime);
    this.filterManager.updateDailyPnl(trade.netPnl, initialCapital);
    this.openPositions.push({ exitTime, positionValue: value });
    this.equityCurve.push({
      time: exit.exitTime,
      equity: this.equity,
      drawdown,
      drawdownPercent: calculateDrawdownPercent(this.peakEquity, this.equity),
    });
  }
}
