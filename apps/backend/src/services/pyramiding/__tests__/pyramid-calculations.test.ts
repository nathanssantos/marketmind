import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../../logging/logger';
import {
  calculateBaseSize,
  calculateInitialPositionSize,
  calculateTotalExposure,
  calculateWeightedAvgPrice,
  countEntries,
  DEFAULT_PYRAMIDING_CONFIG,
  logPyramidDecision,
  newestEntry,
  oldestEntry,
  type ExecutionLike,
} from '../pyramid-calculations';

const { validateQuantityAgainstMinQty } = vi.hoisted(() => ({ validateQuantityAgainstMinQty: vi.fn() }));

vi.mock('../../auto-trading/min-notional-filter', () => ({ getMinNotionalFilterService: () => ({ validateQuantityAgainstMinQty }) }));
vi.mock('../../../logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() } }));

const entry = (entryPrice: string, quantity: string, values: Partial<ExecutionLike> = {}): ExecutionLike => ({
  entryPrice, quantity, openedAt: new Date('2024-01-01'), ...values,
});

const SECOND = entry('100', '3', { openedAt: new Date('2024-01-02') });
const FIRST = entry('110', '2', { openedAt: new Date('2024-01-01') });
const THIRD = entry('120', '1', { openedAt: new Date('2024-01-03') });
const UNSORTED = [SECOND, FIRST, THIRD];

it('keeps the settings of a robot that has none of its own', () => {
  expect(DEFAULT_PYRAMIDING_CONFIG).toEqual({
    mode: 'static', profitThreshold: 0.01, minDistance: 0.005, maxEntries: 5, scaleFactor: 0.8, useAtr: true, useAdx: true, useRsi: false,
    adxThreshold: 25, rsiLowerBound: 40, rsiUpperBound: 60, fiboLevels: ['1', '1.272', '1.618'], leverage: 1, leverageAware: true,
  });
});

describe('calculateWeightedAvgPrice', () => {
  it.each([
    ['no entry', [], 0],
    ['one entry', [entry('50000', '0.5')], 50_000],
    ['entries of the same size', [entry('100', '1'), entry('110', '1')], 105],
    ['entries of different sizes', [entry('100', '2'), entry('200', '3')], 160],
    ['fractions of a coin', [entry('40000', '0.1'), entry('42000', '0.2')], 41_333.333],
    ['an entry with nothing in it', [entry('100', '0')], 0],
  ])('averages %s', (_entries, executions, average) => {
    expect(calculateWeightedAvgPrice(executions)).toBeCloseTo(average, 3);
  });
});

describe('calculateTotalExposure', () => {
  it.each([
    ['no entry', [], 0],
    ['one entry', [entry('100', '2')], 200],
    ['several entries', [entry('50000', '0.1'), entry('51000', '0.05'), entry('52000', '0.15')], 15_350],
  ])('sums the value of %s', (_entries, executions, exposure) => {
    expect(calculateTotalExposure(executions)).toBeCloseTo(exposure);
  });
});

describe('the entries of a position', () => {
  it('finds the oldest and the newest whatever their order', () => {
    expect(oldestEntry(UNSORTED)).toBe(FIRST);
    expect(newestEntry(UNSORTED)).toBe(THIRD);
    expect(oldestEntry([])).toBeUndefined();
  });

  it('counts the entries merged into one trade, and a trade without a count as one', () => {
    expect(countEntries([entry('100', '1', { entryCount: 3 }), entry('100', '1', { entryCount: null })])).toBe(4);
  });
});

describe('calculateBaseSize', () => {
  it.each([
    ['is zero with no entry', [], 0],
    ['is the size of the oldest entry', UNSORTED, 2],
    ['is the first order of a trade that grew', [entry('100', '5', { firstEntryQuantity: '2' })], 2],
    ['is what is left when less than the first order is open', [entry('100', '1', { firstEntryQuantity: '2' })], 1],
  ])('%s', (_rule, executions, size) => {
    expect(calculateBaseSize(executions)).toBe(size);
  });
});

describe('logPyramidDecision', () => {
  it('writes one line with the fields that have a value', () => {
    logPyramidDecision('REJECTED', 'BTCUSDT', 'SHORT', { Reason: 'test', Missing: null, Unknown: undefined, Entries: 0 });

    expect(logger.info).toHaveBeenCalledWith('[Pyramid] rejected · BTCUSDT SHORT · Reason=test · Entries=0');
  });
});

describe('calculateInitialPositionSize', () => {
  const REQUEST = { symbol: 'BTCUSDT', walletBalance: 10_000, entryPrice: 50_000, maxPositionSizePercent: 5, remainingBalance: 10_000, totalWalletExposure: 0 };

  beforeEach(() => {
    vi.clearAllMocks();
    validateQuantityAgainstMinQty.mockReset().mockResolvedValue({ isValid: true });
  });

  it('spends the configured share of the wallet', async () => {
    expect(await calculateInitialPositionSize(REQUEST)).toEqual({ quantity: 0.01, sizePercent: 5, reason: 'Initial entry: 5.0% position (config limit)' });
    expect(validateQuantityAgainstMinQty).toHaveBeenCalledWith('BTCUSDT', 0.01, 50_000, 'FUTURES');
  });

  it('spends no more than the balance that is left', async () => {
    expect(await calculateInitialPositionSize({ ...REQUEST, entryPrice: 10, remainingBalance: 50 })).toMatchObject({ quantity: 5, sizePercent: 0.5 });
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ originalValue: '500.00', adjustedValue: '50.00' }), expect.any(String));
  });

  it('names the watchers that share the wallet', async () => {
    expect((await calculateInitialPositionSize({ ...REQUEST, activeWatchersCount: 3 })).reason).toContain('3 watchers');
  });

  it.each([
    ['nothing is left', { remainingBalance: 0 }],
    ['more than the wallet is in use', { remainingBalance: -100 }],
    ['the wallet is empty', { walletBalance: 0, remainingBalance: 0 }],
  ])('buys nothing when %s', async (_state, changes) => {
    expect(await calculateInitialPositionSize({ ...REQUEST, ...changes })).toEqual({
      quantity: 0, sizePercent: 0, reason: 'No remaining balance available (100% exposure reached)',
    });
  });

  it('buys nothing when the exchange would refuse so small an order', async () => {
    validateQuantityAgainstMinQty.mockResolvedValue({ isValid: false, reason: 'Below minimum notional', minQty: 0.001, minValue: 10 });

    expect(await calculateInitialPositionSize({ ...REQUEST, marketType: 'SPOT' })).toEqual({ quantity: 0, sizePercent: 0, reason: 'Below minimum notional' });
    expect(validateQuantityAgainstMinQty).toHaveBeenCalledWith('BTCUSDT', 0.01, 50_000, 'SPOT');
  });
});
