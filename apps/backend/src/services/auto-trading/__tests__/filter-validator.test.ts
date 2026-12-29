import type { Kline, TradingSetup } from '@marketmind/types';
import { describe, expect, it, vi } from 'vitest';
import { candlesOf, line } from '../../../__tests__/helpers/candles';
import type { WatcherLogBuffer } from '../../watcher-batch-logger';
import type { ActiveWatcher } from '../types';
import { FilterValidator, type FilterValidatorConfig, type FilterValidatorDeps } from '../validation/filter-validator';

const RISING = candlesOf(line({ count: 300, from: 100, step: 1 }), { interval: '1h' });
const FALLING = candlesOf(line({ count: 300, from: 500, step: -1 }), { interval: '1h' });

const watcher: ActiveWatcher = {
  walletId: 'w1',
  userId: 'u1',
  symbol: 'ETHUSDT',
  interval: '1h',
  marketType: 'FUTURES',
  exchange: 'BINANCE',
  enabledStrategies: [],
  lastProcessedTime: 0,
  intervalId: 0 as unknown as ActiveWatcher['intervalId'],
  isManual: false,
};
const longSetup = { type: 'test-setup', direction: 'LONG', entryPrice: 100 } as TradingSetup;

const createLogBuffer = () => ({ addFilterCheck: vi.fn(), addValidationCheck: vi.fn() });
const createDeps = () => ({
  getBtcKlines: vi.fn<FilterValidatorDeps['getBtcKlines']>(async () => RISING),
  getHtfKlines: vi.fn<FilterValidatorDeps['getHtfKlines']>(async () => RISING),
  getCachedFundingRate: vi.fn<FilterValidatorDeps['getCachedFundingRate']>(async () => 0.01),
});

const validate = async (config: Partial<FilterValidatorConfig>, klines: Kline[] = RISING) => {
  const deps = createDeps();
  const logBuffer = createLogBuffer();
  const result = await new FilterValidator(deps).validateFilters(
    watcher, longSetup, config as FilterValidatorConfig, klines, [], logBuffer as unknown as WatcherLogBuffer,
  );
  return { deps, logBuffer, result };
};

describe('FilterValidator', () => {
  it('lets the entry through and logs every filter that ran', async () => {
    const { result, logBuffer } = await validate({ useTrendFilter: true, useAdxFilter: true });

    expect(result).toMatchObject({ passed: true, filterResults: { trendAllowed: true } });
    expect(logBuffer.addFilterCheck.mock.calls.map(([check]) => [check.filterName, check.passed]))
      .toEqual([['Trend (EMA21)', true], ['ADX', true]]);
    expect(logBuffer.addValidationCheck).toHaveBeenCalledTimes(2);
  });

  it('rejects with the filter that blocked and its reason', async () => {
    const { result, logBuffer } = await validate({ useTrendFilter: true }, FALLING);

    expect(result.passed).toBe(false);
    expect(result.rejectionReason).toBe('Trend (EMA21) filter failed');
    expect(result.rejectionDetails?.['reason']).toContain('LONG blocked');
    expect(logBuffer.addValidationCheck).toHaveBeenCalledWith(expect.objectContaining({ name: 'Trend (EMA21)', passed: false }));
  });

  it('reads the series of the watcher', async () => {
    const { deps } = await validate({ useMtfFilter: true, useBtcCorrelationFilter: true, useFundingFilter: true });

    expect(deps.getHtfKlines).toHaveBeenCalledWith({ symbol: 'ETHUSDT', interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' });
    expect(deps.getBtcKlines).toHaveBeenCalledWith('1h', 'FUTURES');
    expect(deps.getCachedFundingRate).toHaveBeenCalledWith('ETHUSDT');
  });
});
