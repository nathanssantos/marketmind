import type { ConfluenceCondition } from '@marketmind/trading-core';
import { INTERVAL_MS, type Kline, type PositionSide, type TradingSetup } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf, line } from '../../../__tests__/helpers/candles';
import type { WatcherLogBuffer } from '../../watcher-batch-logger';

const { findProfile, indicatorRows } = vi.hoisted(() => ({ findProfile: vi.fn(), indicatorRows: vi.fn() }));

vi.mock('../../../db', () => ({ db: { select: () => ({ from: () => ({ where: indicatorRows }) }) } }));
vi.mock('../../database/tradingProfileQueries', () => ({ tradingProfileQueries: { findByIdAndUser: findProfile } }));

import type { ActiveWatcher } from '../types';
import { FilterValidator, type FilterValidatorConfig, type FilterValidatorDeps } from '../validation/filter-validator';

const RISING = candlesOf(line({ count: 300, from: 100, step: 1 }), { interval: '1h' });
const LAST_CLOSE = RISING[299]!.closeTime;
const FALLING_4H = candlesOf(line({ count: 100, from: 500, step: -1 }), {
  interval: '4h', firstOpenTime: LAST_CLOSE + 1 - 100 * INTERVAL_MS['4h'],
});
const RSI_ROW = { id: 'rsi', catalogType: 'rsi', label: 'RSI 14', params: '{"period":14}' };

const condition = (overrides: Partial<ConfluenceCondition>): ConfluenceCondition => ({
  id: 'c1', userIndicatorId: 'rsi', timeframe: 'current', op: 'gt', threshold: 50, tier: 'required', side: 'BOTH', enabled: true, order: 0, weight: 1,
  ...overrides,
});

const watcher = (profileId: string | undefined): ActiveWatcher => ({
  walletId: 'w1', userId: 'u1', symbol: 'ETHUSDT', interval: '1h', marketType: 'FUTURES', exchange: 'BINANCE', profileId,
  enabledStrategies: [], lastProcessedTime: 0, intervalId: 0 as unknown as ActiveWatcher['intervalId'], isManual: false,
});

interface Attempt {
  profileId?: string;
  direction?: PositionSide;
  config?: Partial<FilterValidatorConfig>;
  klines?: Kline[];
  higher?: Kline[];
}

const validate = async (conditions: ConfluenceCondition[], attempt: Attempt = {}) => {
  const { direction = 'LONG', config = {}, klines = RISING, higher = FALLING_4H } = attempt;
  const profileId = 'profileId' in attempt ? attempt.profileId : 'p1';
  findProfile.mockResolvedValue({ confluenceConditions: JSON.stringify(conditions) });
  const logBuffer = { addFilterCheck: vi.fn(), addValidationCheck: vi.fn() };
  const getHtfKlines = vi.fn<FilterValidatorDeps['getHtfKlines']>(async () => higher);
  const result = await new FilterValidator({
    getBtcKlines: async () => [], getHtfKlines, getCachedFundingRate: async () => null,
  }).validateFilters(
    watcher(profileId), { type: 'test-setup', direction } as TradingSetup, config as FilterValidatorConfig, klines, [],
    logBuffer as unknown as WatcherLogBuffer,
  );
  return { result, logBuffer, getHtfKlines };
};

describe('entry conditions of the profile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    indicatorRows.mockResolvedValue([RSI_ROW]);
  });

  it('let the entry through when every required condition passes, and the log says so', async () => {
    const { result, logBuffer } = await validate([condition({})]);

    expect(result.passed).toBe(true);
    expect(logBuffer.addValidationCheck).toHaveBeenCalledWith(expect.objectContaining({ name: 'Entry Conditions', passed: true, value: '1/1' }));
  });

  it('block when one required condition fails, naming it', async () => {
    const { result } = await validate([condition({}), condition({ id: 'c2', op: 'lt' })]);

    expect(result).toMatchObject({
      passed: false,
      rejectionReason: 'Entry Conditions not met',
      rejectionDetails: { reason: 'not met: RSI 14 lt on 1h' },
    });
  });

  it.each([
    ['preferred', { tier: 'preferred' as const }],
    ['turned off', { enabled: false }],
    ['for the other side', { side: 'SHORT' as const }],
  ])('do not block on a failing condition that is %s', async (_, overrides) => {
    expect((await validate([condition({ op: 'lt', ...overrides })])).result.passed).toBe(true);
  });

  it('block a short on a failing condition for shorts', async () => {
    expect((await validate([condition({ op: 'lt', side: 'SHORT' })], { direction: 'SHORT' })).result.passed).toBe(false);
  });

  it('judge another timeframe with its own closed candles', async () => {
    const reboundStillOpen = { ...FALLING_4H[99]!, openTime: LAST_CLOSE + 1, closeTime: LAST_CLOSE + INTERVAL_MS['4h'], close: '9000' };
    const { result, getHtfKlines } = await validate(
      [condition({ timeframe: '4h', op: 'lt' })], { higher: [...FALLING_4H, reboundStillOpen] },
    );

    expect(getHtfKlines).toHaveBeenCalledWith({ symbol: 'ETHUSDT', interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' });
    expect(result.passed).toBe(true);
  });

  it.each([
    ['the indicator was deleted', [], RISING],
    ['there are too few candles', [RSI_ROW], RISING.slice(0, 5)],
    ['there is no candle', [RSI_ROW], []],
  ])('block with no data when %s', async (_, rows, klines) => {
    indicatorRows.mockResolvedValue(rows);

    const { result } = await validate([condition({})], { klines });

    expect(result.passed).toBe(false);
    expect(result.rejectionDetails?.['reason']).toMatch(/^No data: /);
  });

  it('block with no data when they could not be read', async () => {
    indicatorRows.mockRejectedValue(new Error('gone'));

    expect((await validate([condition({})])).result.rejectionDetails?.['reason']).toContain('could not be read (gone)');
  });

  it('are not read for a watcher without a profile or when a filter already blocked', async () => {
    expect((await validate([condition({ op: 'lt' })], { profileId: undefined })).result.passed).toBe(true);
    expect((await validate([condition({})], { config: { useTrendFilter: true }, direction: 'SHORT' })).result.passed).toBe(false);

    expect(findProfile).not.toHaveBeenCalled();
  });
});
