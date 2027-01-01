import type { BacktestConfig, TimeInterval, Kline } from '@marketmind/types';
import chalk from 'chalk';
import { fetchHistoricalKlinesFromAPI } from '../../services/binance/binance-historical';
import { startSpinner } from './spinner';
import {
  validateCapital,
  validateDateRange,
  validateInterval,
  validateNumeric,
  validatePercentage,
  validateRiskReward,
  validateSymbol,
} from './validators';

export interface BacktestOptions {
  strategy: string;
  symbol: string;
  interval: string;
  start: string;
  end: string;
  capital: string;
  stopLoss?: string;
  takeProfit?: string;
  minConfidence?: string;
  positionSize?: string;
  maxConcurrent?: string;
  maxExposure?: string;
  dailyLossLimit?: string;
  commission: string;
  withTrend: boolean;
  verbose: boolean;
}

const optionalPercentage = (value: string | undefined, name: string, { min = 0, max = 100 }: { min?: number; max?: number } = {}): number | undefined =>
  value === undefined ? undefined : validatePercentage(value, name, min, max);

export const readBacktestConfig = (options: BacktestOptions): BacktestConfig => {
  const symbol = validateSymbol(options.symbol);
  const interval = validateInterval(options.interval);
  const { startDate, endDate } = validateDateRange(options.start, options.end);
  const initialCapital = validateCapital(options.capital);
  const stopLossPercent = optionalPercentage(options.stopLoss, 'Stop loss', { min: 0.1, max: 50 });
  const takeProfitPercent = optionalPercentage(options.takeProfit, 'Take profit', { min: 0.1 });
  validateRiskReward(stopLossPercent, takeProfitPercent);
  const maxExposurePercent = optionalPercentage(options.maxExposure, 'Max exposure', { min: 1 });

  return {
    symbol,
    interval,
    startDate,
    endDate,
    initialCapital,
    setupTypes: [options.strategy],
    stopLossPercent,
    takeProfitPercent,
    minConfidence: optionalPercentage(options.minConfidence, 'Min confidence'),
    positionSizePercent: optionalPercentage(options.positionSize, 'Position size', { min: 0.1 }),
    maxConcurrentPositions: options.maxConcurrent === undefined ? undefined : Math.floor(validateNumeric(options.maxConcurrent, 'Max concurrent', 1, 100)),
    maxTotalExposure: maxExposurePercent === undefined ? undefined : maxExposurePercent / 100,
    dailyLossLimit: optionalPercentage(options.dailyLossLimit, 'Daily loss limit', { min: 0.1 }),
    commission: validatePercentage(options.commission, 'Commission', 0, 10) / 100,
    useTrendFilter: options.withTrend,
  };
};

export const fetchCandles = async ({ symbol, interval, startDate, endDate }: BacktestConfig): Promise<Kline[]> => {
  const spinner = startSpinner('Fetching historical data...');
  try {
    const klines = await fetchHistoricalKlinesFromAPI(symbol, interval as TimeInterval, new Date(startDate), new Date(endDate));
    spinner.succeed(chalk.green(`Fetched ${klines.length} candles`));
    console.log('');
    return klines;
  } catch (error) {
    spinner.stop();
    throw error;
  }
};

export const saveWithSpinner = async (what: string, save: () => Promise<string>): Promise<void> => {
  const spinner = startSpinner(`Saving ${what}...`);
  spinner.succeed(chalk.green(`Results saved to: ${await save()}`));
  console.log('');
};
