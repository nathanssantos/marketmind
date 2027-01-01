import { fmt, log, logSection } from '../shared/output.js';
import { directionCsvCells, performanceCsvCells, writeCsv, writeJson, writeText } from '../shared/report.js';
import { OUTPUT_DIRECTORY } from './plan.js';
import { recommendationLines } from './recommendation-sections.js';
import { rankCombinations } from './stage2-combinations.js';
import { baselineLines, combinationLines, filterSensitivityLines, headerLines, parameterSensitivityLines, swingRangeLines } from './summary-sections.js';
import { trailingStopLines } from './trailing-stop-sections.js';
import type { BacktestResultRow, OptimizationResults, Stage1Analysis, TrailingStopResultRow } from './types.js';

const DIRECTION_CSV_HEADER = ['LongT', 'LongWR', 'LongPnL%', 'ShortT', 'ShortWR', 'ShortPnL%'];

const summaryLines = (results: OptimizationResults, analysis: Stage1Analysis): string[] => [
  ...headerLines(results),
  ...baselineLines(results.baselineResults),
  ...parameterSensitivityLines(results),
  ...filterSensitivityLines(results.stage1Results, analysis),
  ...swingRangeLines(results.stage1Results, analysis),
  ...combinationLines(results),
  ...trailingStopLines(results.stage3Results),
  ...recommendationLines(results, analysis),
];

const backtestCsvRows = (rows: BacktestResultRow[]): (string | number)[][] => [
  ['Stage', 'ConfigId', 'FibLong', 'FibShort', 'EntryProg', 'RRLong', 'RRShort', 'Symbol', 'TF', 'Trades', 'WR', 'PnL%', 'PF', 'MaxDD%', 'Sharpe', ...DIRECTION_CSV_HEADER],
  ...rows.map((row) => [
    row.stage,
    row.configId,
    row.fibLong,
    row.fibShort,
    row.entryProgress,
    row.rrLong,
    row.rrShort,
    row.symbol,
    row.timeframe,
    ...performanceCsvCells(row),
    ...directionCsvCells(row),
  ]),
];

const trailingStopCsvRows = (rows: TrailingStopResultRow[]): (string | number)[][] => [
  ['ConfigId', 'BaseConfig', 'ActL', 'ActS', 'DistL', 'DistS', 'StopOffset', 'Symbol', 'TF', 'Trades', 'WR', 'PnL%', 'MaxDD%', 'Sharpe', 'TSExits', 'TPExits', 'SLExits', ...DIRECTION_CSV_HEADER],
  ...rows.map((row) => [
    row.configId,
    row.baseConfigId,
    row.activationLong,
    row.activationShort,
    row.distanceLong,
    row.distanceShort,
    row.stopOffset,
    row.symbol,
    row.timeframe,
    row.totalTrades,
    fmt(row.winRate),
    fmt(row.totalPnlPercent),
    fmt(row.maxDrawdownPercent),
    fmt(row.sharpeRatio),
    row.trailingStopExits,
    row.takeProfitExits,
    row.stopLossExits,
    ...directionCsvCells(row),
  ]),
];

const writeOptimalConfig = (stage2Results: BacktestResultRow[], { swingRange, filterOverrides }: Stage1Analysis): void => {
  const best = rankCombinations(stage2Results)[0];
  if (!best) return;

  const { sample } = best;
  writeJson(OUTPUT_DIRECTORY, 'optimal-config.json', {
    fibonacciTargetLevelLong: sample.fibLong,
    fibonacciTargetLevelShort: sample.fibShort,
    maxFibonacciEntryProgressPercentLong: sample.entryProgress,
    maxFibonacciEntryProgressPercentShort: sample.entryProgress,
    minRiskRewardRatioLong: sample.rrLong,
    minRiskRewardRatioShort: sample.rrShort,
    fibonacciSwingRange: swingRange,
    filters: filterOverrides,
    metrics: {
      avgPnlPercent: best.avgPnl,
      avgSharpe: best.avgSharpe,
      avgWinRate: best.avgWinRate,
      avgMaxDrawdown: best.avgMaxDrawdown,
    },
  });
};

export const writeOptimizationReports = (results: OptimizationResults, analysis: Stage1Analysis): void => {
  const { baselineResults, stage1Results, stage2Results, stage3Results } = results;
  logSection('GENERATING REPORTS');

  writeText(OUTPUT_DIRECTORY, 'summary.txt', summaryLines(results, analysis));
  writeCsv(OUTPUT_DIRECTORY, 'full-results.csv', backtestCsvRows([...baselineResults, ...stage1Results, ...stage2Results]));
  if (stage3Results.length > 0) writeCsv(OUTPUT_DIRECTORY, 'trailing-stop-results.csv', trailingStopCsvRows(stage3Results));
  writeOptimalConfig(stage2Results, analysis);

  log(`\n  All reports saved to: ${OUTPUT_DIRECTORY}`);
};
