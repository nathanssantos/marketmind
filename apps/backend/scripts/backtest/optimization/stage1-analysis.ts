import { fmt, log, logSection, pct } from '../shared/output.js';
import { byBestScore } from '../shared/performance.js';
import { PARAMETER_GRID, type SwingRange } from './plan.js';
import { baselineAveragesOf, filterSensitivityOf, parameterSensitivityOf, swingRangeSensitivityOf } from './stage1-sensitivity.js';
import { SWEEP_PREFIX } from './stage1-sweep.js';
import type { BacktestResultRow, FilterOverrides, OptimizationResults, Stage1Analysis } from './types.js';

const KEPT_VALUES = 2;
const MARKED_VALUES = 3;
const NAME_COLUMN_WIDTH = 30;
const RULE_WIDTH = 70;

const logSubsection = (title: string): void => {
  log(`\n  ${title}:`);
  log(`  ${'-'.repeat(RULE_WIDTH)}`);
};

const topValuesOf = <Value extends string | number>(results: BacktestResultRow[], prefix: string, values: Value[], label: string): Value[] => {
  const ranked = parameterSensitivityOf(results, prefix, values).toSorted(byBestScore);

  log(`\n  ${label}:`);
  for (const [index, { value, avgPnl, avgSharpe, rows }] of ranked.entries()) {
    const marker = index < MARKED_VALUES ? ' <-- TOP' : '';
    log(`    ${String(value).padStart(8)}: PnL ${pct(avgPnl).padStart(10)} | Sharpe ${fmt(avgSharpe).padStart(6)} | n=${rows.length}${marker}`);
  }

  return ranked.slice(0, KEPT_VALUES).map(({ value }) => value);
};

const chooseFilters = (results: BacktestResultRow[]): FilterOverrides => {
  logSubsection('FILTER SENSITIVITY');

  const overrides: FilterOverrides = {};
  for (const { filter, onAvgPnl, offAvgPnl } of filterSensitivityOf(results)) {
    const isBetterOn = onAvgPnl > offAvgPnl;
    log(`    ${filter.padEnd(NAME_COLUMN_WIDTH)}: ON=${pct(onAvgPnl).padStart(10)} OFF=${pct(offAvgPnl).padStart(10)} -> ${isBetterOn ? 'ON' : 'OFF'}`);
    overrides[filter] = isBetterOn;
  }
  return overrides;
};

const chooseSwingRange = (results: BacktestResultRow[]): SwingRange => {
  logSubsection('SWING RANGE');

  const sensitivity = swingRangeSensitivityOf(results);
  for (const { swingRange, avgPnl, count } of sensitivity) {
    log(`    ${swingRange.padEnd(NAME_COLUMN_WIDTH)}: PnL ${pct(avgPnl).padStart(10)} | n=${count}`);
  }

  const nearest = sensitivity.find(({ swingRange }) => swingRange === 'nearest');
  const extended = sensitivity.find(({ swingRange }) => swingRange === 'extended');
  if (!nearest || !extended) return 'nearest';

  const best = extended.avgPnl > nearest.avgPnl ? 'extended' : 'nearest';
  log(`    -> Best: ${best}`);
  return best;
};

export const analyzeStage1 = ({ stage1Results, baselineResults }: Pick<OptimizationResults, 'stage1Results' | 'baselineResults'>): Stage1Analysis => {
  logSection('STAGE 1 ANALYSIS - Finding top parameter values');
  log(`  Baseline avg PnL: ${pct(baselineAveragesOf(baselineResults).avgPnl)}`);

  return {
    topValues: {
      fibonacciTargetLevelLong: topValuesOf(stage1Results, SWEEP_PREFIX.fibonacciTargetLevelLong, PARAMETER_GRID.fibonacciTargetLevelLong, 'Fibonacci Target Level LONG'),
      fibonacciTargetLevelShort: topValuesOf(stage1Results, SWEEP_PREFIX.fibonacciTargetLevelShort, PARAMETER_GRID.fibonacciTargetLevelShort, 'Fibonacci Target Level SHORT'),
      maxFibonacciEntryProgressPercent: topValuesOf(stage1Results, SWEEP_PREFIX.maxFibonacciEntryProgressPercent, PARAMETER_GRID.maxFibonacciEntryProgressPercent, 'Max Entry Progress %'),
      minRiskRewardRatioLong: topValuesOf(stage1Results, SWEEP_PREFIX.minRiskRewardRatioLong, PARAMETER_GRID.minRiskRewardRatioLong, 'Min R:R LONG'),
      minRiskRewardRatioShort: topValuesOf(stage1Results, SWEEP_PREFIX.minRiskRewardRatioShort, PARAMETER_GRID.minRiskRewardRatioShort, 'Min R:R SHORT'),
    },
    filterOverrides: chooseFilters(stage1Results),
    swingRange: chooseSwingRange(stage1Results),
  };
};
