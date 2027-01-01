import { TRAILING_STOP_USER_DEFAULTS } from '@marketmind/types';
import { fmt, pct } from '../shared/output.js';
import { averageOf, byBestAveragePnl } from '../shared/performance.js';
import { rule } from '../shared/report.js';
import { isProductionFilterOn, PRODUCTION_BASE, SWEPT_FILTERS } from './plan.js';
import { baselineAveragesOf } from './stage1-sensitivity.js';
import { rankCombinations } from './stage2-combinations.js';
import { summaryHeading } from './summary-sections.js';
import type { BacktestResultRow, FilterOverrides, OptimizationResults, Stage1Analysis, TrailingStopResultRow } from './types.js';

const RULE_WIDTH = 80;

interface Recommendation {
  name: string;
  production: string | number;
  best: string | number;
  unit?: string;
}

const changeLines = (recommendations: Recommendation[], unchangedMessage: string): string[] => {
  const changes = recommendations.filter(({ production, best }) => best !== production);
  if (changes.length === 0) return [`  ${unchangedMessage}`];
  return changes.map(({ name, production, best, unit = '' }) => `  ${name}: ${production}${unit} -> ${best}${unit}`);
};

const parameterChangeLines = (best: BacktestResultRow): string[] => [
  'PARAMETER CHANGES RECOMMENDED:',
  rule(RULE_WIDTH),
  ...changeLines([
    { name: 'fibonacciTargetLevelLong', production: PRODUCTION_BASE.fibonacciTargetLevelLong, best: best.fibLong },
    { name: 'fibonacciTargetLevelShort', production: PRODUCTION_BASE.fibonacciTargetLevelShort, best: best.fibShort },
    { name: 'maxFibonacciEntryProgressPercent', production: PRODUCTION_BASE.maxFibonacciEntryProgressPercentLong, best: best.entryProgress },
    { name: 'minRiskRewardRatioLong', production: PRODUCTION_BASE.minRiskRewardRatioLong, best: best.rrLong },
    { name: 'minRiskRewardRatioShort', production: PRODUCTION_BASE.minRiskRewardRatioShort, best: best.rrShort },
  ], 'No changes needed - production defaults are optimal!'),
];

const stateOf = (isOn: boolean): string => (isOn ? 'ON' : 'OFF');

const filterChangeLines = (filterOverrides: FilterOverrides): string[] => [
  '',
  'FILTER CHANGES RECOMMENDED:',
  rule(RULE_WIDTH),
  ...changeLines(
    SWEPT_FILTERS.flatMap((filter) => {
      const isBetterOn = filterOverrides[filter];
      return isBetterOn === undefined ? [] : [{ name: filter, production: stateOf(isProductionFilterOn(filter)), best: stateOf(isBetterOn) }];
    }),
    'No filter changes needed - production defaults are optimal!',
  ),
];

const swingRangeChangeLines = (swingRange: Stage1Analysis['swingRange']): string[] =>
  swingRange === PRODUCTION_BASE.fibonacciSwingRange
    ? []
    : ['', `  fibonacciSwingRange: ${PRODUCTION_BASE.fibonacciSwingRange} -> ${swingRange}`];

const bestCombinationLines = ({ stage2Results, baselineResults }: OptimizationResults, analysis: Stage1Analysis): string[] => {
  const best = rankCombinations(stage2Results)[0];
  if (!best) return [];

  const { configId, sample, avgPnl, avgSharpe, avgWinRate } = best;
  return [
    'BEST OVERALL CONFIG (Stage 2):',
    `  ${configId}`,
    `  Fib Long: ${sample.fibLong} | Fib Short: ${sample.fibShort}`,
    `  Entry Progress: ${sample.entryProgress}% | R:R Long: ${sample.rrLong} | R:R Short: ${sample.rrShort}`,
    `  Avg PnL: ${pct(avgPnl)} | Sharpe: ${fmt(avgSharpe)} | WR: ${fmt(avgWinRate)}%`,
    `  Improvement vs baseline: ${pct(avgPnl - baselineAveragesOf(baselineResults).avgPnl)}`,
    '',
    ...parameterChangeLines(sample),
    ...filterChangeLines(analysis.filterOverrides),
    ...swingRangeChangeLines(analysis.swingRange),
  ];
};

const bestTrailingStopLines = (stage3Results: TrailingStopResultRow[]): string[] => {
  const best = [...Map.groupBy(stage3Results, ({ configId }) => configId).values()]
    .map((rows) => ({ sample: rows[0]!, avgPnl: averageOf(rows, ({ totalPnlPercent }) => totalPnlPercent) }))
    .toSorted(byBestAveragePnl)[0]?.sample;
  if (!best) return [];

  const production = TRAILING_STOP_USER_DEFAULTS;
  return [
    '',
    'TRAILING STOP CHANGES RECOMMENDED:',
    rule(RULE_WIDTH),
    ...changeLines([
      { name: 'trailingActivationPercentLong', production: production.trailingActivationPercentLong * 100, best: best.activationLong, unit: '%' },
      { name: 'trailingActivationPercentShort', production: production.trailingActivationPercentShort * 100, best: best.activationShort, unit: '%' },
      { name: 'trailingDistancePercentLong', production: production.trailingDistancePercentLong * 100, best: best.distanceLong, unit: '%' },
      { name: 'trailingDistancePercentShort', production: production.trailingDistancePercentShort * 100, best: best.distanceShort, unit: '%' },
      { name: 'trailingStopOffsetPercent', production: production.trailingStopOffsetPercent, best: best.stopOffset },
    ], 'No changes needed - production trailing stop defaults are optimal!'),
  ];
};

export const recommendationLines = (results: OptimizationResults, analysis: Stage1Analysis): string[] => [
  '',
  ...summaryHeading('RECOMMENDATIONS'),
  ...bestCombinationLines(results, analysis),
  ...bestTrailingStopLines(results.stage3Results),
];
