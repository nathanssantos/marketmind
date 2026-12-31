import { fmt, log, logSection } from '../shared/output.js';
import { averageOf, averagePerformanceOf, byBestScore, type AveragePerformance, type Performance } from '../shared/performance.js';
import {
  countCell,
  heading,
  numberCell,
  pctCell,
  performanceCsvCells,
  rule,
  shareCell,
  tableRow,
  writeCsv,
  writeJson,
  writeText,
} from '../shared/report.js';
import { BASELINE_PRESET_ID, FILTER_PRESETS, FVG_PRESET_ID } from './filter-presets.js';
import type { RankingPlan } from './ranking-run.js';

const LOG_WIDTH = 100;
const WIDTH = 120;
const BREAKDOWN_TABLE_WIDTH = 85;
const IMPACT_TABLE_WIDTH = 80;
const STRATEGY_COLUMN_WIDTH = 38;
const PRESET_COLUMN_WIDTH = 20;
const MOST_IMPROVED_COUNT = 20;
const MOST_HURT_COUNT = 10;
const EXPORTED_COUNT = 30;

export interface PresetResult extends Performance {
  strategyId: string;
  presetId: string;
  symbol: string;
}

interface PresetSummary extends AveragePerformance {
  strategyId: string;
  presetId: string;
  avgProfitFactor: number;
}

interface FvgImpact {
  strategyId: string;
  baselinePnl: number;
  fvgPnl: number;
  delta: number;
}

const summarizePresets = (strategyId: string, results: PresetResult[]): PresetSummary[] =>
  [...Map.groupBy(results, ({ presetId }) => presetId)].map(([presetId, rows]) => ({
    strategyId,
    presetId,
    ...averagePerformanceOf(rows),
    avgProfitFactor: averageOf(rows, ({ profitFactor }) => profitFactor),
  }));

const bestPresetOf = (summaries: PresetSummary[]): PresetSummary =>
  summaries.reduce((best, summary) => (summary.score > best.score ? summary : best));

const performanceCells = ({ avgPnl, avgSharpe, avgWinRate, avgProfitFactor, totalTrades }: PresetSummary): string[] => [
  pctCell(avgPnl),
  numberCell(avgSharpe),
  shareCell(avgWinRate),
  numberCell(avgProfitFactor),
  countCell(totalTrades),
];

const headerLines = ({ startDate, endDate, symbols, timeframe }: RankingPlan): string[] => [
  ...heading('STRATEGY × FILTER PRESET RANKING', WIDTH),
  `Generated: ${new Date().toISOString()}`,
  `Period: ${startDate} to ${endDate}`,
  `Symbols: ${symbols.join(', ')} | Timeframe: ${timeframe}`,
  '',
  'FILTER PRESETS:',
  ...FILTER_PRESETS.map(({ id, label }) => `  ${id.padEnd(PRESET_COLUMN_WIDTH)} - ${label}`),
  '',
];

const bestPresetLines = (bestPresets: PresetSummary[]): string[] => [
  'BEST PRESET PER STRATEGY (sorted by score)',
  rule(WIDTH),
  'Strategy                               | Best Preset          | Avg PnL %  | Sharpe | WR %   | PF     | Trades',
  rule(WIDTH),
  ...bestPresets.map((best) => tableRow(best.strategyId.padEnd(STRATEGY_COLUMN_WIDTH), best.presetId.padEnd(PRESET_COLUMN_WIDTH), ...performanceCells(best))),
];

const strategyBreakdownLines = (strategyId: string, summaries: PresetSummary[]): string[] => {
  const best = bestPresetOf(summaries);
  return [
    strategyId,
    '  Preset                | Avg PnL %  | Sharpe | WR %   | PF     | Trades | Score',
    `  ${rule(BREAKDOWN_TABLE_WIDTH)}`,
    ...FILTER_PRESETS.map(({ id }) => {
      const summary = summaries.find(({ presetId }) => presetId === id);
      if (!summary) return `  ${tableRow(id.padEnd(PRESET_COLUMN_WIDTH), '(no results)')}`;
      const marker = summary === best ? '*' : ' ';
      return `${marker} ${tableRow(id.padEnd(PRESET_COLUMN_WIDTH), ...performanceCells(summary), numberCell(summary.score, 7))}`;
    }),
    '',
  ];
};

const breakdownLines = (summariesByStrategy: [string, PresetSummary[]][]): string[] => [
  '',
  ...heading('PER-STRATEGY BREAKDOWN (best preset highlighted with *)', WIDTH),
  '',
  ...summariesByStrategy.flatMap(([strategyId, summaries]) => strategyBreakdownLines(strategyId, summaries)),
];

const fvgImpactOf = ([strategyId, summaries]: [string, PresetSummary[]]): FvgImpact[] => {
  const baseline = summaries.find(({ presetId }) => presetId === BASELINE_PRESET_ID);
  const fvg = summaries.find(({ presetId }) => presetId === FVG_PRESET_ID);
  if (!baseline || !fvg) return [];
  return [{ strategyId, baselinePnl: baseline.avgPnl, fvgPnl: fvg.avgPnl, delta: fvg.avgPnl - baseline.avgPnl }];
};

const impactTableLines = (title: string, impacts: FvgImpact[]): string[] => [
  title,
  'Strategy                               | Baseline PnL | FVG PnL    | Delta',
  rule(IMPACT_TABLE_WIDTH),
  ...impacts.map(({ strategyId, baselinePnl, fvgPnl, delta }) =>
    tableRow(strategyId.padEnd(STRATEGY_COLUMN_WIDTH), pctCell(baselinePnl, 12), pctCell(fvgPnl), pctCell(delta, 8))),
];

const fvgImpactLines = (impacts: FvgImpact[]): string[] => [
  ...heading('FVG FILTER IMPACT ANALYSIS', WIDTH),
  '',
  ...impactTableLines('FVG filter improves these strategies most (top 20):', impacts.slice(0, MOST_IMPROVED_COUNT)),
  '',
  ...impactTableLines('FVG filter hurts these strategies most (bottom 10):', impacts.slice(-MOST_HURT_COUNT).toReversed()),
];

const csvRows = (results: PresetResult[]): (string | number)[][] => [
  ['Strategy', 'Preset', 'Symbol', 'Trades', 'WinRate', 'PnL%', 'ProfitFactor', 'MaxDD%', 'Sharpe'],
  ...results.map((result) => [result.strategyId, result.presetId, result.symbol, ...performanceCsvCells(result)]),
];

const exportedPresetOf = ({ strategyId, presetId, avgPnl, avgSharpe, avgWinRate, score }: PresetSummary) => ({
  strategyId,
  bestPreset: presetId,
  avgPnlPercent: +fmt(avgPnl),
  avgSharpe: +fmt(avgSharpe),
  avgWinRate: +fmt(avgWinRate),
  score: +fmt(score),
});

export const writeFilterRankingReports = (resultsByStrategy: Map<string, PresetResult[]>, plan: RankingPlan): void => {
  logSection('GENERATING REPORTS', LOG_WIDTH);

  const summariesByStrategy = [...resultsByStrategy]
    .filter(([, results]) => results.length > 0)
    .map(([strategyId, results]): [string, PresetSummary[]] => [strategyId, summarizePresets(strategyId, results)]);
  const bestPresets = summariesByStrategy.map(([, summaries]) => bestPresetOf(summaries)).toSorted(byBestScore);
  const byStrategyId = summariesByStrategy.toSorted(([a], [b]) => (a < b ? -1 : 1));
  const impacts = byStrategyId.flatMap(fvgImpactOf).toSorted((a, b) => b.delta - a.delta);

  writeText(plan.outputDirectory, 'filter-ranking.txt', [
    ...headerLines(plan),
    ...bestPresetLines(bestPresets),
    ...breakdownLines(byStrategyId),
    ...fvgImpactLines(impacts),
  ]);
  writeCsv(plan.outputDirectory, 'filter-results.csv', csvRows([...resultsByStrategy.values()].flat()));
  writeJson(plan.outputDirectory, 'top-strategies-by-filter.json', bestPresets.slice(0, EXPORTED_COUNT).map(exportedPresetOf));

  log(`\n  All reports saved to: ${plan.outputDirectory}`);
};
