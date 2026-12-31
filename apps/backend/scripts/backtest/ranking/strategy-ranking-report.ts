import { fmt, log, logSection, pct } from '../shared/output.js';
import {
  averageOf,
  averagePerformanceOf,
  averagePnlByDirectionOf,
  byBestScore,
  type AveragePerformance,
  type Performance,
  type PerformanceByDirection,
} from '../shared/performance.js';
import {
  countCell,
  directionCsvCells,
  doubleRule,
  heading,
  numberCell,
  pctCell,
  performanceCsvCells,
  rankCell,
  rule,
  shareCell,
  tableRow,
  writeCsv,
  writeJson,
  writeText,
} from '../shared/report.js';
import type { RankingPlan } from './ranking-run.js';

const WIDTH = 140;
const SYMBOL_TABLE_WIDTH = 100;
const CONSISTENCY_TABLE_WIDTH = 120;
const STRATEGY_COLUMN_WIDTH = 37;
const PNL_COLUMN_WIDTH = 10;
const SYMBOL_TABLE_ROWS = 30;
const RECOMMENDED_COUNT = 10;
const EXPORTED_COUNT = 20;
const MIN_TRADES_PER_SYMBOL = 5;

export interface StrategyResult extends Performance, PerformanceByDirection {
  strategyId: string;
  symbol: string;
}

interface StrategyRanking extends AveragePerformance {
  strategyId: string;
  avgProfitFactor: number;
  avgMaxDrawdown: number;
  bySymbol: Map<string, StrategyResult>;
}

const rankStrategies = (results: StrategyResult[]): StrategyRanking[] =>
  [...Map.groupBy(results, ({ strategyId }) => strategyId)]
    .map(([strategyId, rows]) => ({
      strategyId,
      ...averagePerformanceOf(rows),
      avgProfitFactor: averageOf(rows, ({ profitFactor }) => profitFactor),
      avgMaxDrawdown: averageOf(rows, ({ maxDrawdownPercent }) => maxDrawdownPercent),
      bySymbol: new Map(rows.map((row) => [row.symbol, row])),
    }))
    .toSorted(byBestScore);

const coversEverySymbol = ({ bySymbol }: StrategyRanking, symbols: string[], accepts: (result: StrategyResult) => boolean): boolean =>
  bySymbol.size >= symbols.length && [...bySymbol.values()].every(accepts);

const baseAssetOf = (symbol: string): string => symbol.replace(/USDT$/, '');

const symbolPnlTitle = (symbol: string): string => `${baseAssetOf(symbol)} PnL %`.padEnd(PNL_COLUMN_WIDTH);

const strategyCell = (strategyId: string): string => strategyId.padEnd(STRATEGY_COLUMN_WIDTH);

const headerLines = (rankings: StrategyRanking[], results: StrategyResult[], plan: RankingPlan): string[] => [
  ...heading('STRATEGY RANKING - All Strategies Backtest Results', WIDTH),
  `Generated: ${new Date().toISOString()}`,
  `Period: ${plan.startDate} to ${plan.endDate}`,
  `Symbols: ${plan.symbols.join(', ')}`,
  `Timeframe: ${plan.timeframe}`,
  'Market: FUTURES | Leverage: 1x | Config: Production defaults',
  `Total strategies tested: ${rankings.length}`,
  `Total backtests: ${results.length}`,
  doubleRule(WIDTH),
  '',
];

const overallRankingLines = (rankings: StrategyRanking[]): string[] => [
  'OVERALL RANKING (sorted by composite score: 60% PnL + 40% Sharpe)',
  rule(WIDTH),
  'Rank | Strategy                              | Avg PnL %  | Sharpe | WR %   | PF     | Max DD % | Trades | Score   | L PnL %    | S PnL %',
  rule(WIDTH),
  ...rankings.map((ranking, index) => {
    const { avgLongPnl, avgShortPnl } = averagePnlByDirectionOf([...ranking.bySymbol.values()]);
    return tableRow(
      rankCell(index),
      strategyCell(ranking.strategyId),
      pctCell(ranking.avgPnl),
      numberCell(ranking.avgSharpe),
      shareCell(ranking.avgWinRate),
      numberCell(ranking.avgProfitFactor),
      shareCell(ranking.avgMaxDrawdown, 7),
      countCell(ranking.totalTrades),
      numberCell(ranking.score, 7),
      pctCell(avgLongPnl),
      pctCell(avgShortPnl),
    );
  }),
];

const profitabilityLines = (rankings: StrategyRanking[]): string[] => {
  const profitable = rankings.filter(({ avgPnl }) => avgPnl > 0).length;
  const unprofitable = rankings.filter(({ avgPnl }) => avgPnl <= 0).length;
  const withoutTrades = rankings.filter(({ totalTrades }) => totalTrades === 0).length;
  return ['', ...heading(`SUMMARY: ${profitable} profitable | ${unprofitable} unprofitable | ${withoutTrades} with zero trades`, WIDTH), ''];
};

const symbolTableLines = (rankings: StrategyRanking[], symbol: string): string[] => {
  const results = rankings
    .flatMap(({ bySymbol }) => bySymbol.get(symbol) ?? [])
    .toSorted((a, b) => b.totalPnlPercent - a.totalPnlPercent)
    .slice(0, SYMBOL_TABLE_ROWS);

  return [
    symbol,
    rule(SYMBOL_TABLE_WIDTH),
    'Rank | Strategy                              | PnL %      | Sharpe | WR %   | PF     | Max DD % | Trades | L PnL %    | S PnL %',
    rule(SYMBOL_TABLE_WIDTH),
    ...results.map((result, index) => tableRow(
      rankCell(index),
      strategyCell(result.strategyId),
      pctCell(result.totalPnlPercent),
      numberCell(result.sharpeRatio),
      shareCell(result.winRate),
      numberCell(result.profitFactor),
      shareCell(result.maxDrawdownPercent, 7),
      countCell(result.totalTrades),
      pctCell(result.long.pnlPercent),
      pctCell(result.short.pnlPercent),
    )),
    '',
  ];
};

const symbolBreakdownLines = (rankings: StrategyRanking[], symbols: string[]): string[] => [
  'PER-SYMBOL BREAKDOWN (Top 30 strategies)',
  rule(WIDTH),
  '',
  ...symbols.flatMap((symbol) => symbolTableLines(rankings, symbol)),
];

const consistencyTableLines = (consistent: StrategyRanking[], symbols: string[]): string[] => {
  if (consistent.length === 0) return ['  No strategy was profitable on every symbol.', ''];

  const symbolPnlCell = ({ bySymbol }: StrategyRanking, symbol: string): string => pctCell(bySymbol.get(symbol)?.totalPnlPercent ?? 0);
  return [
    `  ${consistent.length} strategies profitable on every symbol:`,
    '',
    `  ${tableRow('Rank', strategyCell('Strategy'), 'Avg PnL % ', ...symbols.map(symbolPnlTitle), 'Sharpe', 'Score')}`,
    `  ${rule(CONSISTENCY_TABLE_WIDTH)}`,
    ...consistent.map((ranking, index) => `  ${tableRow(
      rankCell(index),
      strategyCell(ranking.strategyId),
      pctCell(ranking.avgPnl),
      ...symbols.map((symbol) => symbolPnlCell(ranking, symbol)),
      numberCell(ranking.avgSharpe),
      numberCell(ranking.score, 7),
    )}`),
  ];
};

const consistencyLines = (rankings: StrategyRanking[], symbols: string[]): string[] => [
  ...heading('CONSISTENCY ANALYSIS (strategies profitable on EVERY symbol)', WIDTH),
  '',
  ...consistencyTableLines(rankings.filter((ranking) => coversEverySymbol(ranking, symbols, ({ totalPnlPercent }) => totalPnlPercent > 0)), symbols),
];

const recommendationLines = (qualified: StrategyRanking[], symbols: string[]): string[] => [
  '',
  ...heading('TOP 10 RECOMMENDED (best composite score with min 5 trades per symbol)', WIDTH),
  '',
  ...qualified.slice(0, RECOMMENDED_COUNT).flatMap(({ strategyId, avgPnl, avgSharpe, avgWinRate, avgProfitFactor, score, bySymbol }, index) => [
    `#${index + 1} ${strategyId}`,
    `   Avg PnL: ${pct(avgPnl)} | Sharpe: ${fmt(avgSharpe)} | WR: ${fmt(avgWinRate)}% | PF: ${fmt(avgProfitFactor)} | Score: ${fmt(score)}`,
    ...symbols.flatMap((symbol) => bySymbol.get(symbol) ?? []).map(({ symbol, totalPnlPercent, winRate, totalTrades, long, short, maxDrawdownPercent }) =>
      `   ${symbol}: PnL ${pct(totalPnlPercent)} | WR ${fmt(winRate)}% | ${totalTrades} trades (L:${long.trades} S:${short.trades}) | DD ${fmt(maxDrawdownPercent)}%`),
    '',
  ]),
];

const csvRows = (results: StrategyResult[]): (string | number)[][] => [
  ['Strategy', 'Symbol', 'Trades', 'WinRate', 'PnL%', 'ProfitFactor', 'MaxDD%', 'Sharpe', 'LongTrades', 'LongWR', 'LongPnL%', 'ShortTrades', 'ShortWR', 'ShortPnL%'],
  ...results.map((result) => [result.strategyId, result.symbol, ...performanceCsvCells(result), ...directionCsvCells(result)]),
];

const exportedStrategyOf = ({ strategyId, avgPnl, avgSharpe, avgWinRate, avgProfitFactor, avgMaxDrawdown, totalTrades, score, bySymbol }: StrategyRanking) => ({
  strategyId,
  avgPnlPercent: +fmt(avgPnl),
  avgSharpe: +fmt(avgSharpe),
  avgWinRate: +fmt(avgWinRate),
  avgProfitFactor: +fmt(avgProfitFactor),
  avgMaxDrawdown: +fmt(avgMaxDrawdown),
  totalTrades,
  score: +fmt(score),
  bySymbol: Object.fromEntries(
    [...bySymbol].map(([symbol, result]) => [symbol, {
      pnlPercent: +fmt(result.totalPnlPercent),
      winRate: +fmt(result.winRate),
      trades: result.totalTrades,
      sharpe: +fmt(result.sharpeRatio),
      maxDrawdown: +fmt(result.maxDrawdownPercent),
    }]),
  ),
});

export const writeStrategyRankingReports = (results: StrategyResult[], plan: RankingPlan): void => {
  const { symbols, outputDirectory } = plan;
  logSection('GENERATING REPORTS');

  const rankings = rankStrategies(results);
  const qualified = rankings.filter((ranking) => coversEverySymbol(ranking, symbols, ({ totalTrades }) => totalTrades >= MIN_TRADES_PER_SYMBOL));

  writeText(outputDirectory, 'ranking.txt', [
    ...headerLines(rankings, results, plan),
    ...overallRankingLines(rankings),
    ...profitabilityLines(rankings),
    ...symbolBreakdownLines(rankings, symbols),
    ...consistencyLines(rankings, symbols),
    ...recommendationLines(qualified, symbols),
  ]);
  writeCsv(outputDirectory, 'results.csv', csvRows(results));
  writeJson(outputDirectory, 'top-strategies.json', qualified.slice(0, EXPORTED_COUNT).map(exportedStrategyOf));

  log(`\n  All reports saved to: ${outputDirectory}`);
};
