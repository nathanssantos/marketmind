import './shared/environment.js';
import type { TimeInterval } from '@marketmind/types';
import { DEFAULT_ENABLED_SETUPS } from '../../src/constants/index.js';
import { BacktestEngine } from '../../src/services/backtesting/BacktestEngine.js';
import { createKlineLoader } from './shared/kline-loader.js';
import { fmt, log, messageOf, pct, signed } from './shared/output.js';
import { averageOf, performanceOf, type Performance } from './shared/performance.js';
import { PRODUCTION_FILTERS, PRODUCTION_TRADING } from './shared/production-config.js';
import { countCell, numberCell, pctCell } from './shared/report.js';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT'];
const STRATEGIES = [...DEFAULT_ENABLED_SETUPS];
const TIMEFRAME: TimeInterval = '1h';
const START_DATE = '2024-01-01';
const END_DATE = '2026-02-01';
const FVG_PROXIMITY_PERCENT = 0.5;

const BASE_CONFIG = {
  ...PRODUCTION_TRADING,
  ...PRODUCTION_FILTERS,
  startDate: START_DATE,
  endDate: END_DATE,
  useBtcCorrelationFilter: false,
  useFundingFilter: false,
  fvgFilterProximityPercent: FVG_PROXIMITY_PERCENT,
  simulateFundingRates: false,
  simulateLiquidation: false,
};

const DOUBLE_RULE = '═'.repeat(79);
const RULE = '─'.repeat(109);
const STRATEGY_COLUMN_WIDTH = 31;
const SYMBOL_COLUMN_WIDTH = 8;
const RELEVANT_SHARPE_CHANGE = 0.05;
const LISTED_COMPARISONS = 5;

interface Comparison {
  strategy: string;
  symbol: string;
  baseline: Performance;
  withFvg: Performance;
  tradeReduction: number;
  winRateChange: number;
  pnlChange: number;
  sharpeChange: number;
}

const loadKlines = createKlineLoader({
  startDate: START_DATE,
  endDate: END_DATE,
  loadLog: {
    onBackfill: (symbol) => log(`  [backfill] ${symbol} — fetching from Binance...`),
    onLoaded: ({ symbol, loadedCount }) => log(`  [cache] ${symbol}: ${loadedCount} klines loaded`),
  },
});

const runBacktest = async (strategyId: string, symbol: string, useFvgFilter: boolean): Promise<Performance | null> => {
  const klines = await loadKlines(symbol, TIMEFRAME);
  try {
    const { metrics } = await new BacktestEngine().run({ ...BASE_CONFIG, setupTypes: [strategyId], symbol, interval: TIMEFRAME, useFvgFilter }, klines);
    return performanceOf(metrics);
  } catch (error) {
    log(`  [Error] ${strategyId}/${symbol}: ${messageOf(error)}`);
    return null;
  }
};

const compare = async (strategy: string, symbol: string): Promise<Comparison[]> => {
  const baseline = await runBacktest(strategy, symbol, false);
  const withFvg = await runBacktest(strategy, symbol, true);
  if (!baseline || !withFvg) return [];

  return [{
    strategy,
    symbol,
    baseline,
    withFvg,
    tradeReduction: baseline.totalTrades > 0 ? ((baseline.totalTrades - withFvg.totalTrades) / baseline.totalTrades) * 100 : 0,
    winRateChange: withFvg.winRate - baseline.winRate,
    pnlChange: withFvg.totalPnlPercent - baseline.totalPnlPercent,
    sharpeChange: withFvg.sharpeRatio - baseline.sharpeRatio,
  }];
};

const compareAll = async (): Promise<Comparison[]> => {
  const comparisons: Comparison[] = [];
  const total = STRATEGIES.length * SYMBOLS.length;
  let started = 0;

  for (const symbol of SYMBOLS) {
    for (const strategy of STRATEGIES) {
      started++;
      process.stdout.write(`\r  [${started}/${total}] ${strategy} / ${symbol}              `);
      comparisons.push(...await compare(strategy, symbol));
    }
  }
  return comparisons;
};

const logHeader = (): void => {
  log('');
  log(DOUBLE_RULE);
  log('  FVG FILTER IMPACT ANALYSIS — DEFAULT_ENABLED_SETUPS');
  log(`  Strategies: ${STRATEGIES.length} | Symbols: ${SYMBOLS.join(', ')} | TF: ${TIMEFRAME}`);
  log(`  Period: ${START_DATE} → ${END_DATE} | FVG proximity: ${FVG_PROXIMITY_PERCENT}%`);
  log(DOUBLE_RULE);
  log('');
};

const nameCells = ({ strategy, symbol }: Comparison): string => `${strategy.padEnd(STRATEGY_COLUMN_WIDTH)} ${symbol.padEnd(SYMBOL_COLUMN_WIDTH)}`;

const performanceCells = ({ winRate, totalPnlPercent, sharpeRatio, profitFactor }: Performance): string =>
  `${fmt(winRate)}%  ${pctCell(totalPnlPercent, 8)}  ${numberCell(sharpeRatio)}  ${fmt(profitFactor)}`;

const comparisonLine = (comparison: Comparison): string => {
  const { baseline, withFvg, tradeReduction, winRateChange, pnlChange, sharpeChange } = comparison;
  const baselineCells = `${countCell(baseline.totalTrades, 4)}  ${performanceCells(baseline)}`;
  const reductionCell = `(-${fmt(tradeReduction)}%)`.padStart(8);
  const fvgCells = `${countCell(withFvg.totalTrades, 4)}${reductionCell}  ${performanceCells(withFvg)}`;
  const changeCells = `${signed(winRateChange).padStart(7)}%  ${signed(pnlChange).padStart(7)}%  ${signed(sharpeChange).padStart(7)}`;
  return `  ${nameCells(comparison)} | ${baselineCells} | ${fvgCells} | ${changeCells}`;
};

const logComparisons = (comparisons: Comparison[]): void => {
  log('\n');
  log(RULE);
  log('  Strategy                       Symbol   | Baseline                            | FVG Filter                          | Δ WR     Δ PnL     Δ Sharpe');
  log('                                          | Trades  WR%    PnL%    Sharpe  PF   | Trades  WR%    PnL%    Sharpe  PF   |');
  log(RULE);
  for (const comparison of comparisons) log(comparisonLine(comparison));
  log(RULE);
  log('');
};

const logSummary = (comparisons: Comparison[], { improved, degraded }: Record<'improved' | 'degraded', Comparison[]>): void => {
  const neutral = comparisons.filter(({ sharpeChange }) => Math.abs(sharpeChange) <= RELEVANT_SHARPE_CHANGE);

  log('  SUMMARY');
  log(`  Total comparisons : ${comparisons.length}`);
  log(`  Avg trade reduction: ${fmt(averageOf(comparisons, ({ tradeReduction }) => tradeReduction))}% fewer trades with FVG filter`);
  log(`  Avg win rate change: ${pct(averageOf(comparisons, ({ winRateChange }) => winRateChange))}`);
  log(`  Avg PnL change     : ${pct(averageOf(comparisons, ({ pnlChange }) => pnlChange))}`);
  log(`  Avg Sharpe change  : ${signed(averageOf(comparisons, ({ sharpeChange }) => sharpeChange))}`);
  log('');
  log(`  Improved (Sharpe > +0.05): ${improved.length} combos`);
  log(`  Neutral  (|Sharpe| ≤ 0.05): ${neutral.length} combos`);
  log(`  Degraded (Sharpe < -0.05): ${degraded.length} combos`);
  log('');
};

const sharpeStepOf = ({ baseline, withFvg, sharpeChange }: Comparison): string =>
  `Sharpe ${fmt(baseline.sharpeRatio)} → ${fmt(withFvg.sharpeRatio)} (${signed(sharpeChange)})`;

const tradeStepOf = ({ baseline, withFvg }: Comparison): string => `Trades: ${baseline.totalTrades} → ${withFvg.totalTrades}`;

const logTopGainers = (improved: Comparison[]): void => {
  if (improved.length === 0) return;
  log('  TOP GAINERS (by Sharpe improvement):');
  for (const comparison of improved.toSorted((a, b) => b.sharpeChange - a.sharpeChange).slice(0, LISTED_COMPARISONS)) {
    const winRateStep = `WR ${fmt(comparison.baseline.winRate, 1)}% → ${fmt(comparison.withFvg.winRate, 1)}%`;
    log(`    ${nameCells(comparison)} ${sharpeStepOf(comparison)}  ${winRateStep}  ${tradeStepOf(comparison)}`);
  }
  log('');
};

const logDegraded = (degraded: Comparison[]): void => {
  if (degraded.length === 0) return;
  log('  DEGRADED (FVG filter hurts these strategies):');
  for (const comparison of degraded.toSorted((a, b) => a.sharpeChange - b.sharpeChange).slice(0, LISTED_COMPARISONS)) {
    log(`    ${nameCells(comparison)} ${sharpeStepOf(comparison)}  ${tradeStepOf(comparison)}`);
  }
  log('');
};

logHeader();
const comparisons = await compareAll();
const improved = comparisons.filter(({ sharpeChange }) => sharpeChange > RELEVANT_SHARPE_CHANGE);
const degraded = comparisons.filter(({ sharpeChange }) => sharpeChange < -RELEVANT_SHARPE_CHANGE);

logComparisons(comparisons);
logSummary(comparisons, { improved, degraded });
logTopGainers(improved);
logDegraded(degraded);

log(DOUBLE_RULE);
log('  Done.');
log('');

process.exit(0);
