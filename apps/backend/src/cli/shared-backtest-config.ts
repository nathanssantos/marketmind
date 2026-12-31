import { FILTER_DEFAULTS } from '@marketmind/types';
import type { MultiWatcherBacktestConfig, PositionSide } from '@marketmind/types';
import { DEFAULT_ENABLED_SETUPS } from '../constants/index.js';

export const ENABLED_SETUPS = DEFAULT_ENABLED_SETUPS;

export const DEFAULT_BACKTEST_PARAMS = {
  initialCapital: 1000,
  leverage: 1,
  positionSizePercent: 10,
  cooldownMinutes: 15,
  marketType: 'FUTURES' as const,
} as const;

export const VOLUME_FILTER_CONFIG = {
  longConfig: {
    useObvCheck: FILTER_DEFAULTS.useObvCheckLong,
    obvLookback: FILTER_DEFAULTS.volumeFilterObvLookbackLong,
  },
  shortConfig: {
    useObvCheck: FILTER_DEFAULTS.useObvCheckShort,
    obvLookback: FILTER_DEFAULTS.volumeFilterObvLookbackShort,
  },
};

export type BaseBacktestConfig = Omit<MultiWatcherBacktestConfig, 'watchers' | 'startDate' | 'endDate'>;

export const createBaseConfig = (): BaseBacktestConfig => ({
  initialCapital: DEFAULT_BACKTEST_PARAMS.initialCapital,
  positionSizePercent: DEFAULT_BACKTEST_PARAMS.positionSizePercent,
  minRiskRewardRatio: 0.5,
  setupTypes: [...ENABLED_SETUPS],
  useSharedExposure: true,
  marketType: DEFAULT_BACKTEST_PARAMS.marketType,
  leverage: DEFAULT_BACKTEST_PARAMS.leverage,

  useCooldown: true,
  cooldownMinutes: DEFAULT_BACKTEST_PARAMS.cooldownMinutes,

  useVolumeFilter: false,
  volumeFilterConfig: VOLUME_FILTER_CONFIG,

  useMomentumTimingFilter: false,
  useMtfFilter: false,
  useMarketRegimeFilter: false,

  useStochasticFilter: false,
  useAdxFilter: true,
  useTrendFilter: true,
  maxFibonacciEntryProgressPercentLong: 127.2,
  maxFibonacciEntryProgressPercentShort: 127.2,
  useFundingFilter: false,
  useBtcCorrelationFilter: false,
  useConfluenceScoring: false,
  trendFilterPeriod: 21,

  tpCalculationMode: 'fibonacci',
  fibonacciTargetLevel: 'auto',
  fibonacciTargetLevelLong: '3.618',
  fibonacciTargetLevelShort: '1.272',
});

export const cliArgument = (name: string): string | undefined => {
  const prefix = `--${name}=`;
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
};

interface BacktestCliArguments {
  symbol: string;
  interval: string;
  startDate: string;
  endDate: string;
}

export const parseCliArgs = (): BacktestCliArguments => ({
  symbol: cliArgument('symbol') ?? 'BTCUSDT',
  interval: cliArgument('interval') ?? '4h',
  startDate: cliArgument('start') ?? '2023-01-01',
  endDate: cliArgument('end') ?? '2026-01-01',
});

export const formatCurrency = (value: number): string =>
  value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatPercent = (value: number): string => `${value.toFixed(2)}%`;

export const formatDuration = (minutes: number): string => {
  if (minutes < 60) return `${minutes.toFixed(0)}m`;
  if (minutes < 1440) return `${(minutes / 60).toFixed(1)}h`;
  return `${(minutes / 1440).toFixed(1)}d`;
};

export const printConfig = (): void => {
  console.log('> BACKTEST CONFIGURATION:');
  console.log(`   • Capital: $${formatCurrency(DEFAULT_BACKTEST_PARAMS.initialCapital)}`);
  console.log(`   • Leverage: ${DEFAULT_BACKTEST_PARAMS.leverage}x`);
  console.log(`   • Setups: ${ENABLED_SETUPS.length} strategies`);
  console.log('   • BTC Correlation Filter: OFF');
  console.log('   • Volume Filter: OFF');
  console.log('   • Momentum Timing Filter: OFF');
  console.log('   • EMA Trend Filter: ON');
  console.log('   • ADX Filter: ON');
  console.log('   • TP Mode: Fibonacci (auto)');
  console.log(`   • Cooldown: ${DEFAULT_BACKTEST_PARAMS.cooldownMinutes} min\n`);
};

export interface DirectionalMetrics {
  pnl: number;
  trades: number;
  winRate: number;
  profitFactor: number;
  avgWin: number;
  avgLoss: number;
}

const profitFactorOf = (won: number, lost: number): number => {
  if (lost > 0) return won / lost;
  return won > 0 ? Infinity : 0;
};

const sumOf = (amounts: number[]): number => amounts.reduce((sum, amount) => sum + amount, 0);

export const calculateDirectionalMetrics = (trades: { side: PositionSide; pnl?: number }[]): DirectionalMetrics => {
  const results = trades.flatMap(({ pnl }) => (pnl === undefined ? [] : [pnl]));
  if (results.length === 0) return { pnl: 0, trades: 0, winRate: 0, profitFactor: 0, avgWin: 0, avgLoss: 0 };

  const wins = results.filter((pnl) => pnl > 0);
  const losses = results.filter((pnl) => pnl <= 0);
  const won = sumOf(wins);
  const lost = Math.abs(sumOf(losses));

  return {
    pnl: won - lost,
    trades: results.length,
    winRate: (wins.length / results.length) * 100,
    profitFactor: profitFactorOf(won, lost),
    avgWin: wins.length > 0 ? won / wins.length : 0,
    avgLoss: losses.length > 0 ? lost / losses.length : 0,
  };
};
