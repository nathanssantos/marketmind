import 'dotenv/config';
import { MultiWatcherBacktestEngine } from '../services/backtesting/MultiWatcherBacktestEngine';
import { BACKTEST_TIMEFRAMES } from '@marketmind/types';
import {
  ENABLED_SETUPS,
  createBaseConfig,
  parseCliArgs,
  formatPercent,
  formatDuration,
  printConfig,
} from './shared-backtest-config';
import {
  byPnl,
  comparedRunOf,
  countColumn,
  dollars,
  dollarsColumn,
  percentColumn,
  printBanner,
  printTable,
  profitFactorColumn,
  profitFactorText,
  type ComparedRun,
} from './utils/comparison-report';

const BANNER_WIDTH = 120;

interface TimeframeRun extends ComparedRun {
  interval: string;
}

const averageOf = (runs: TimeframeRun[], figure: 'pnl' | 'winRate' | 'trades'): number =>
  runs.reduce((sum, run) => sum + run[figure], 0) / runs.length;

const intervalsOf = (runs: TimeframeRun[]): string => runs.map(({ interval }) => interval).join(', ');

const rowsWithTheBestMarked = (runs: TimeframeRun[], columnsOf: (run: TimeframeRun) => string[]): string[] =>
  runs.map((run, place) => [place === 0 ? '>' : '  ', run.interval.padEnd(8), ...columnsOf(run)].join(' '));

const runEveryTimeframe = async (): Promise<TimeframeRun[]> => {
  const { symbol, startDate, endDate } = parseCliArgs();
  const baseConfig = createBaseConfig();
  console.log(`> Symbol: ${symbol} (FUTURES)`);
  console.log(`# Period: ${startDate} to ${endDate}`);
  console.log(`⏱️  Timeframes: ${BACKTEST_TIMEFRAMES.join(', ')}\n`);
  printConfig();

  const runs: TimeframeRun[] = [];
  for (const interval of BACKTEST_TIMEFRAMES) {
    console.log(`~ Testing ${interval}...`);
    const watchers = [{ symbol, interval, marketType: 'FUTURES' as const, setupTypes: [...ENABLED_SETUPS] }];
    const run = comparedRunOf(await new MultiWatcherBacktestEngine({ ...baseConfig, watchers, startDate, endDate }).run());
    runs.push({ interval, ...run });
    console.log(`   ✓ P&L: ${dollars(run.pnl)} | WR: ${formatPercent(run.winRate)} | Trades: ${run.trades}`);
  }
  return runs;
};

const printRankings = ({ rankedByPnl, rankedByWinRate, rankedByDrawdown }: Record<'rankedByPnl' | 'rankedByWinRate' | 'rankedByDrawdown', TimeframeRun[]>): void => {
  printBanner('RESULTS BY P&L', BANNER_WIDTH);
  printTable({
    header: 'Interval    P&L          P&L%     Trades   WinRate    PF     MaxDD    AvgDuration   LONG P&L     SHORT P&L',
    width: 115,
    rows: rowsWithTheBestMarked(rankedByPnl, ({ pnl, pnlPct, trades, winRate, profitFactor, maxDrawdown, avgTradeDuration, long, short }) => [
      dollarsColumn(pnl), percentColumn(pnlPct), countColumn(trades), percentColumn(winRate), profitFactorColumn(profitFactor, 6),
      percentColumn(maxDrawdown), formatDuration(avgTradeDuration).padStart(12), dollarsColumn(long.pnl), dollarsColumn(short.pnl),
    ]),
  });

  printBanner('RESULTS BY WIN RATE', BANNER_WIDTH);
  printTable({
    header: 'Interval    WinRate    Trades   PF       P&L          LONG WR     SHORT WR',
    width: 80,
    rows: rowsWithTheBestMarked(rankedByWinRate, ({ pnl, trades, winRate, profitFactor, long, short }) => [
      percentColumn(winRate), countColumn(trades), profitFactorColumn(profitFactor, 6), dollarsColumn(pnl), percentColumn(long.winRate, 10), percentColumn(short.winRate, 10),
    ]),
  });

  printBanner('RESULTS BY DRAWDOWN (lower is better)', BANNER_WIDTH);
  printTable({
    header: 'Interval    MaxDD      P&L          WinRate    PF       Trades',
    width: 70,
    rows: rowsWithTheBestMarked(rankedByDrawdown, ({ pnl, trades, winRate, profitFactor, maxDrawdown }) => [
      percentColumn(maxDrawdown), dollarsColumn(pnl), percentColumn(winRate), profitFactorColumn(profitFactor, 6), countColumn(trades),
    ]),
  });
};

const printBestTimeframes = ({ bestByPnl, bestByWinRate, bestByDrawdown }: Record<'bestByPnl' | 'bestByWinRate' | 'bestByDrawdown', TimeframeRun>): void => {
  printBanner('FINAL SUMMARY', BANNER_WIDTH);
  console.log(`> BEST P&L: ${bestByPnl.interval}`);
  console.log(`   • P&L: ${dollars(bestByPnl.pnl)} (${formatPercent(bestByPnl.pnlPct)})`);
  console.log(`   • Win Rate: ${formatPercent(bestByPnl.winRate)} | Profit Factor: ${profitFactorText(bestByPnl.profitFactor)}`);
  console.log(`   • Trades: ${bestByPnl.trades} | Max Drawdown: ${formatPercent(bestByPnl.maxDrawdown)}`);
  console.log(`   • LONG: ${dollars(bestByPnl.long.pnl)} | SHORT: ${dollars(bestByPnl.short.pnl)}`);

  if (bestByWinRate.interval !== bestByPnl.interval) {
    console.log(`\n> BEST WIN RATE: ${bestByWinRate.interval}`);
    console.log(`   • Win Rate: ${formatPercent(bestByWinRate.winRate)} | P&L: ${dollars(bestByWinRate.pnl)}`);
  }

  if (bestByDrawdown.interval !== bestByPnl.interval && bestByDrawdown.interval !== bestByWinRate.interval) {
    console.log(`\n> LOWEST DRAWDOWN: ${bestByDrawdown.interval}`);
    console.log(`   • Max Drawdown: ${formatPercent(bestByDrawdown.maxDrawdown)} | P&L: ${dollars(bestByDrawdown.pnl)}`);
  }
};

const printOverallStatistics = (runs: TimeframeRun[]): void => {
  const profitable = runs.filter(({ pnl }) => pnl > 0);
  const unprofitable = runs.filter(({ pnl }) => pnl <= 0);
  console.log('\n> OVERALL STATISTICS:');
  console.log(`   • Profitable timeframes: ${profitable.length}/${runs.length}`);
  if (profitable.length > 0) console.log(`     ${intervalsOf(profitable)}`);
  if (unprofitable.length > 0) console.log(`   • Unprofitable timeframes: ${intervalsOf(unprofitable)}`);

  console.log('\n> AVERAGES:');
  console.log(`   • Average P&L: ${dollars(averageOf(runs, 'pnl'))}`);
  console.log(`   • Average Win Rate: ${formatPercent(averageOf(runs, 'winRate'))}`);
  console.log(`   • Average Trades: ${averageOf(runs, 'trades').toFixed(0)}`);
};

const compareTimeframes = async (): Promise<void> => {
  console.log('# Timeframe Comparison - BTC FUTURES');
  console.log('==========================================\n');

  const runs = await runEveryTimeframe();
  const rankedByPnl = runs.toSorted(byPnl);
  const rankedByWinRate = runs.toSorted((a, b) => b.winRate - a.winRate);
  const rankedByDrawdown = runs.toSorted((a, b) => a.maxDrawdown - b.maxDrawdown);
  printRankings({ rankedByPnl, rankedByWinRate, rankedByDrawdown });

  const [bestByPnl] = rankedByPnl;
  const [bestByWinRate] = rankedByWinRate;
  const [bestByDrawdown] = rankedByDrawdown;
  if (!bestByPnl || !bestByWinRate || !bestByDrawdown) return;
  printBestTimeframes({ bestByPnl, bestByWinRate, bestByDrawdown });
  printOverallStatistics(runs);

  console.log(`\n${'═'.repeat(BANNER_WIDTH)}`);
  console.log(`\n✓ Analysis complete! Recommendation: use timeframe ${bestByPnl.interval} for best P&L.`);
  process.exit(0);
};

compareTimeframes().catch(console.error);
