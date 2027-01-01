import { TRAILING_STOP_USER_DEFAULTS } from '@marketmind/types';
import { fmt, pct } from '../shared/output.js';
import { averageOf, averagePnlByDirectionOf } from '../shared/performance.js';
import { countCell, doubleRule, heading, numberCell, pctCell, rankCell, rule, shareCell, tableRow } from '../shared/report.js';
import { ACTIVE_STRATEGIES, isProductionFilterOn, PARAMETER_GRID, PRODUCTION_BASE, SYMBOLS, TIMEFRAMES } from './plan.js';
import { baselineAveragesOf, filterSensitivityOf, parameterSensitivityOf, swingRangeSensitivityOf } from './stage1-sensitivity.js';
import { SWEEP_PREFIX } from './stage1-sweep.js';
import { rankCombinations } from './stage2-combinations.js';
import type { BacktestResultRow, OptimizationResults, Stage1Analysis } from './types.js';

const WIDTH = 120;
const BASELINE_RULE_WIDTH = 80;
const SENSITIVITY_TABLE_WIDTH = 100;
const COMBINATION_TABLE_WIDTH = 160;
const COMBINATION_TABLE_ROWS = 20;
const COMBINATION_COLUMN_WIDTH = 47;
const FILTER_COLUMN_WIDTH = 30;
const SWING_RANGE_COLUMN_WIDTH = 12;

const REPORTED_PARAMETERS = [
  { parameter: 'fibonacciTargetLevelLong', label: 'Fibonacci Target LONG' },
  { parameter: 'fibonacciTargetLevelShort', label: 'Fibonacci Target SHORT' },
  { parameter: 'maxFibonacciEntryProgressPercent', label: 'Max Entry Progress %' },
  { parameter: 'minRiskRewardRatioLong', label: 'Min R:R LONG' },
  { parameter: 'minRiskRewardRatioShort', label: 'Min R:R SHORT' },
] as const;

export const summaryHeading = (title: string): string[] => [...heading(title, WIDTH), ''];

export const headerLines = ({ baselineResults, stage1Results, stage2Results, stage3Results }: OptimizationResults): string[] => [
  ...heading('PRODUCTION-PARITY OPTIMIZATION RESULTS', WIDTH),
  `Generated: ${new Date().toISOString()}`,
  `Period: ${PRODUCTION_BASE.startDate} to ${PRODUCTION_BASE.endDate}`,
  `Symbols: ${SYMBOLS.join(', ')}`,
  `Timeframes: ${TIMEFRAMES.join(', ')}`,
  `Strategies: ${ACTIVE_STRATEGIES.length} (portfolio mode)`,
  `Market: ${PRODUCTION_BASE.marketType} | Leverage: ${PRODUCTION_BASE.leverage}`,
  `Total backtests: S1=${baselineResults.length + stage1Results.length} S2=${stage2Results.length} S3=${stage3Results.length}`,
  doubleRule(WIDTH),
  '',
];

const baselineSymbolLine = ([symbol, rows]: [string, BacktestResultRow[]]): string => {
  const { avgLongPnl, avgShortPnl } = averagePnlByDirectionOf(rows);
  const avgPnl = averageOf(rows, ({ totalPnlPercent }) => totalPnlPercent);
  return `  ${symbol}: PnL ${pct(avgPnl)} (L:${pct(avgLongPnl)} S:${pct(avgShortPnl)})`;
};

export const baselineLines = (baselineResults: BacktestResultRow[]): string[] => {
  const { avgPnl, avgSharpe } = baselineAveragesOf(baselineResults);
  return [
    'PRODUCTION BASELINE',
    rule(BASELINE_RULE_WIDTH),
    `  Fib Long: ${PRODUCTION_BASE.fibonacciTargetLevelLong} | Fib Short: ${PRODUCTION_BASE.fibonacciTargetLevelShort}`,
    `  Entry Progress Long: ${PRODUCTION_BASE.maxFibonacciEntryProgressPercentLong}% | Entry Progress Short: ${PRODUCTION_BASE.maxFibonacciEntryProgressPercentShort}% | R:R Long: ${PRODUCTION_BASE.minRiskRewardRatioLong} | R:R Short: ${PRODUCTION_BASE.minRiskRewardRatioShort}`,
    `  Trailing LONG Activation: ${TRAILING_STOP_USER_DEFAULTS.trailingActivationPercentLong * 100}%`,
    `  Trailing SHORT Activation: ${TRAILING_STOP_USER_DEFAULTS.trailingActivationPercentShort * 100}%`,
    `  Avg PnL: ${pct(avgPnl)} | Avg Sharpe: ${fmt(avgSharpe)}`,
    '',
    ...[...Map.groupBy(baselineResults, ({ symbol }) => symbol)].map(baselineSymbolLine),
  ];
};

const parameterTableLines = ({ parameter, label }: (typeof REPORTED_PARAMETERS)[number], stage1Results: BacktestResultRow[], baselinePnl: number): string[] => [
  label,
  rule(SENSITIVITY_TABLE_WIDTH),
  'Value    | Avg PnL %   | Avg Sharpe | Avg WR %  | Avg L PnL % | Avg S PnL % | Trades | vs Baseline',
  rule(SENSITIVITY_TABLE_WIDTH),
  ...parameterSensitivityOf<string | number>(stage1Results, SWEEP_PREFIX[parameter], PARAMETER_GRID[parameter]).map(({ value, rows, avgPnl, avgSharpe, avgWinRate, totalTrades }) => {
    const { avgLongPnl, avgShortPnl } = averagePnlByDirectionOf(rows);
    return tableRow(
      String(value).padStart(8),
      pctCell(avgPnl, 11),
      numberCell(avgSharpe, 10),
      shareCell(avgWinRate, 8),
      pctCell(avgLongPnl, 11),
      pctCell(avgShortPnl, 11),
      countCell(totalTrades),
      pctCell(avgPnl - baselinePnl),
    );
  }),
  '',
];

export const parameterSensitivityLines = ({ stage1Results, baselineResults }: OptimizationResults): string[] => {
  const { avgPnl } = baselineAveragesOf(baselineResults);
  return [
    '',
    ...summaryHeading('STAGE 1 - PARAMETER SENSITIVITY'),
    ...REPORTED_PARAMETERS.flatMap((reported) => parameterTableLines(reported, stage1Results, avgPnl)),
  ];
};

export const filterSensitivityLines = (stage1Results: BacktestResultRow[], { filterOverrides }: Stage1Analysis): string[] => [
  ...summaryHeading('FILTER SENSITIVITY (ON vs OFF)'),
  'Filter                         | ON PnL %    | OFF PnL %   | Best  | Applied',
  rule(SENSITIVITY_TABLE_WIDTH),
  ...filterSensitivityOf(stage1Results).map(({ filter, onAvgPnl, offAvgPnl }) => {
    const best = filterOverrides[filter] ? 'ON' : 'OFF';
    const applied = filterOverrides[filter] ?? isProductionFilterOn(filter);
    return tableRow(filter.padEnd(FILTER_COLUMN_WIDTH), pctCell(onAvgPnl, 11), pctCell(offAvgPnl, 11), best.padStart(5), applied ? 'ON' : 'OFF');
  }),
];

export const swingRangeLines = (stage1Results: BacktestResultRow[], analysis: Stage1Analysis): string[] => [
  '',
  'SWING RANGE',
  rule(SENSITIVITY_TABLE_WIDTH),
  ...swingRangeSensitivityOf(stage1Results).map(({ swingRange, avgPnl, count }) => {
    const marker = swingRange === analysis.swingRange ? ' <-- SELECTED' : '';
    return `  ${swingRange.padEnd(SWING_RANGE_COLUMN_WIDTH)}: PnL ${pctCell(avgPnl)} | n=${count}${marker}`;
  }),
];

export const combinationLines = ({ stage2Results, baselineResults }: OptimizationResults): string[] => {
  const baselinePnl = baselineAveragesOf(baselineResults).avgPnl;
  return [
    '',
    ...summaryHeading('STAGE 2 - TOP COMBINATIONS'),
    'TOP 20 COMBINATIONS',
    rule(COMBINATION_TABLE_WIDTH),
    'Rank | Config                                          | Avg PnL %  | Sharpe | WR %   | L PnL %    | S PnL %    | Max DD % | Trades | vs BL',
    rule(COMBINATION_TABLE_WIDTH),
    ...rankCombinations(stage2Results).slice(0, COMBINATION_TABLE_ROWS).map((combination, index) => tableRow(
      rankCell(index),
      combination.configId.padEnd(COMBINATION_COLUMN_WIDTH),
      pctCell(combination.avgPnl),
      numberCell(combination.avgSharpe),
      shareCell(combination.avgWinRate),
      pctCell(combination.avgLongPnl),
      pctCell(combination.avgShortPnl),
      shareCell(combination.avgMaxDrawdown, 7),
      countCell(combination.totalTrades),
      pctCell(combination.avgPnl - baselinePnl, 8),
    )),
  ];
};
