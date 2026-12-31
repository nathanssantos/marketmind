import { averageOf, averagePerformanceOf, type AveragePerformance } from '../shared/performance.js';
import { SWEPT_FILTERS, SWING_RANGES, type SweptFilter, type SwingRange } from './plan.js';
import { filterSweepName, SWEEP_PREFIX } from './stage1-sweep.js';
import type { BacktestResultRow } from './types.js';

export interface ParameterSensitivity<Value> extends AveragePerformance {
  value: Value;
  rows: BacktestResultRow[];
}

interface FilterSensitivity {
  filter: SweptFilter;
  onAvgPnl: number;
  offAvgPnl: number;
}

interface SwingRangeSensitivity {
  swingRange: SwingRange;
  avgPnl: number;
  count: number;
}

const averagePnlOf = (rows: BacktestResultRow[]): number => averageOf(rows, ({ totalPnlPercent }) => totalPnlPercent);

const rowsOf = (results: BacktestResultRow[], sweepName: string): BacktestResultRow[] => results.filter(({ configId }) => configId === sweepName);

export const parameterSensitivityOf = <Value extends string | number>(results: BacktestResultRow[], prefix: string, values: Value[]): ParameterSensitivity<Value>[] =>
  values
    .map((value) => ({ value, rows: rowsOf(results, `${prefix}${value}`) }))
    .filter(({ rows }) => rows.length > 0)
    .map(({ value, rows }) => ({ value, rows, ...averagePerformanceOf(rows) }));

export const filterSensitivityOf = (results: BacktestResultRow[]): FilterSensitivity[] =>
  SWEPT_FILTERS
    .map((filter) => ({ filter, on: rowsOf(results, filterSweepName(filter, true)), off: rowsOf(results, filterSweepName(filter, false)) }))
    .filter(({ on, off }) => on.length > 0 && off.length > 0)
    .map(({ filter, on, off }) => ({ filter, onAvgPnl: averagePnlOf(on), offAvgPnl: averagePnlOf(off) }));

export const swingRangeSensitivityOf = (results: BacktestResultRow[]): SwingRangeSensitivity[] =>
  SWING_RANGES
    .map((swingRange) => ({ swingRange, rows: rowsOf(results, `${SWEEP_PREFIX.swingRange}${swingRange}`) }))
    .filter(({ rows }) => rows.length > 0)
    .map(({ swingRange, rows }) => ({ swingRange, avgPnl: averagePnlOf(rows), count: rows.length }));

export const baselineAveragesOf = (baselineResults: BacktestResultRow[]): Pick<AveragePerformance, 'avgPnl' | 'avgSharpe'> =>
  baselineResults.length > 0 ? averagePerformanceOf(baselineResults) : { avgPnl: 0, avgSharpe: 0 };
