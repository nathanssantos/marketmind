import { fmt, log, logSection, pct } from '../shared/output.js';
import { splitByDirection } from '../shared/performance.js';
import { runBacktest, type Series } from './backtest-runs.js';
import { PRODUCTION_BASE } from './plan.js';
import type { NamedOverrides, RunOutcome } from './types.js';

const VALIDATION_SERIES: Series = { symbol: 'BTCUSDT', timeframe: '4h' };

const VALIDATION_CONFIGS: NamedOverrides[] = [
  { name: 'baseline (production)', overrides: {} },
  { name: 'fib-long=1.272', overrides: { fibonacciTargetLevelLong: '1.272' } },
  { name: 'rr-long=1.5', overrides: { minRiskRewardRatioLong: 1.5 } },
];

const logOutcome = ({ metrics, trades }: RunOutcome): void => {
  const { long, short } = splitByDirection(trades);
  log(`    Trades: ${metrics.totalTrades} (L:${long.trades} S:${short.trades})`);
  log(`    PnL: ${pct(metrics.totalPnlPercent)} (L:${pct(long.pnlPercent)} S:${pct(short.pnlPercent)})`);
  log(`    WR: ${fmt(metrics.winRate)}% | PF: ${fmt(metrics.profitFactor)} | Sharpe: ${fmt(metrics.sharpeRatio ?? 0)}`);
};

export const everyValidationConfigTrades = async (): Promise<boolean> => {
  logSection('VALIDATION - Running 3 quick backtests on BTCUSDT/4h');

  for (const { name, overrides } of VALIDATION_CONFIGS) {
    log(`\n  Testing: ${name}`);
    const outcome = await runBacktest({ ...PRODUCTION_BASE, ...overrides }, VALIDATION_SERIES);
    if (!outcome) {
      log(`  FAILED: No result for ${name}`);
      return false;
    }

    logOutcome(outcome);
    if (outcome.metrics.totalTrades === 0) {
      log(`  ABORT: Zero trades for ${name}`);
      return false;
    }
  }

  log('\n  Validation PASSED - all configs produced trades');
  return true;
};
