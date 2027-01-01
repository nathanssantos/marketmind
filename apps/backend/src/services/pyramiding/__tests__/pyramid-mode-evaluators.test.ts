import { beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf, line, randomWalk } from '../../../__tests__/helpers/candles';
import { storedRow } from '../../../__tests__/helpers/stored-row';
import { tradeExecutions, type TradeExecution } from '../../../db/schema';
import { DEFAULT_PYRAMIDING_CONFIG, type PyramidConfig, type PyramidEvaluation } from '../pyramid-calculations';
import { evaluateDynamicPyramid, evaluateFibonacciPyramid } from '../pyramid-mode-evaluators';

const { openTrades } = vi.hoisted(() => ({ openTrades: vi.fn() }));

vi.mock('../../../db', () => ({ db: { select: () => ({ from: () => ({ where: openTrades }) }) } }));
vi.mock('../../../logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() } }));

const TARGET = { userId: 'user-1', walletId: 'wallet-1', symbol: 'BTCUSDT' };

describe('evaluateDynamicPyramid', () => {
  const CONFIG: PyramidConfig = { ...DEFAULT_PYRAMIDING_CONFIG, mode: 'dynamic', leverage: 4 };
  const TRENDING = candlesOf(line({ count: 60, from: 100, step: 1 }), { interval: '1h' });
  const SIDEWAYS = candlesOf(randomWalk({ count: 60, seed: 7, step: 0.02 }), { interval: '1h' });
  const VOLATILE = [...TRENDING.slice(0, -1), { ...TRENDING.at(-1)!, high: '400' }];
  const evaluateStatic = vi.fn();
  const staticEvaluation: PyramidEvaluation = { canPyramid: true, reason: 'Pyramid allowed', suggestedSize: 0.5, currentEntries: 1, maxEntries: 5, profitPercent: 0.02, exposurePercent: 10 };

  beforeEach(() => {
    evaluateStatic.mockReset().mockResolvedValue(staticEvaluation);
  });

  it('refuses a weak trend without the static check', async () => {
    expect(await evaluateDynamicPyramid({ ...TARGET, evaluateStatic, direction: 'LONG', currentPrice: 100, klines: SIDEWAYS, config: CONFIG })).toEqual({
      canPyramid: false, reason: expect.stringMatching(/^ADX .* below threshold \(25\)/), suggestedSize: 0, currentEntries: 0, maxEntries: 5, profitPercent: 0, exposurePercent: 0,
      adxValue: expect.any(Number), mode: 'dynamic', adjustedScaleFactor: 0.8, adjustedMinDistance: expect.any(Number),
    });
    expect(evaluateStatic).not.toHaveBeenCalled();
  });

  it('asks the static check with the distance adjusted and the scale factor as configured', async () => {
    const evaluation = await evaluateDynamicPyramid({ ...TARGET, evaluateStatic, direction: 'LONG', currentPrice: 110, klines: VOLATILE, config: CONFIG });

    expect(evaluation).toEqual({ ...staticEvaluation, mode: 'dynamic', adxValue: expect.closeTo(100, 0), adjustedScaleFactor: 0.4, adjustedMinDistance: 0.01 });
    expect(evaluateStatic).toHaveBeenCalledWith({ ...TARGET, direction: 'LONG', currentPrice: 110, config: { ...CONFIG, minDistance: 0.01 } });
  });

  it('passes on the refusal of the static check', async () => {
    const refusal = { ...staticEvaluation, canPyramid: false, reason: 'Max entries reached' };
    evaluateStatic.mockResolvedValue(refusal);

    expect(await evaluateDynamicPyramid({ ...TARGET, evaluateStatic, direction: 'LONG', currentPrice: 110, klines: TRENDING, config: CONFIG })).toMatchObject({ ...refusal, mode: 'dynamic' });
  });
});

describe('evaluateFibonacciPyramid', () => {
  const CONFIG: PyramidConfig = { ...DEFAULT_PYRAMIDING_CONFIG, mode: 'fibonacci' };

  const holding = (...trades: Partial<TradeExecution>[]): void => {
    openTrades.mockResolvedValue(trades.map((trade) => storedRow(tradeExecutions, { entryPrice: '100', quantity: '1', side: 'LONG', stopLoss: '90', openedAt: new Date('2024-01-01'), ...trade })));
  };

  const evaluateAt = (currentPrice: number, { stopLoss = null, direction = 'LONG', config = CONFIG }: { stopLoss?: number | null; direction?: 'LONG' | 'SHORT'; config?: PyramidConfig } = {}) =>
    evaluateFibonacciPyramid({ ...TARGET, direction, currentPrice, stopLoss, config });

  it.each([
    ['there is no position', [], 'No existing position to pyramid into', 0],
    ['the position has every entry it may have', Array.from({ length: 5 }, () => ({})), 'Maximum entries reached (5)', 5],
    ['one trade holds every entry it may have', [{ entryCount: 5 }], 'Maximum entries reached (5)', 5],
    ['there is no stop to measure the risk by', [{ stopLoss: null }], 'Stop loss required for Fibonacci pyramid mode', 1],
  ])('refuses when %s', async (_state, trades, reason, currentEntries) => {
    holding(...trades);

    expect(await evaluateAt(110)).toEqual({ canPyramid: false, reason, suggestedSize: 0, currentEntries, maxEntries: 5, profitPercent: 0, exposurePercent: 0, mode: 'fibonacci' });
  });

  it('waits for the level and says which one', async () => {
    holding({});

    expect(await evaluateAt(105)).toEqual({
      canPyramid: false, reason: 'Waiting for Fibonacci 1 level (110.0000)', suggestedSize: 0, currentEntries: 1, maxEntries: 5, profitPercent: 0.05, exposurePercent: 0, mode: 'fibonacci', fiboTriggerLevel: '1',
    });
  });

  it.each([
    ['LONG', 113, '90', 0.13],
    ['SHORT', 87, '110', 0.13],
  ] as const)('adds to a %s that reached a level', async (side, currentPrice, stopLoss, profitPercent) => {
    holding({ side, stopLoss });

    expect(await evaluateAt(currentPrice, { direction: side })).toEqual({
      canPyramid: true, reason: 'Fibonacci 1.272 level triggered', suggestedSize: 0.8, currentEntries: 1, maxEntries: 5, profitPercent: expect.closeTo(profitPercent, 10), exposurePercent: 0,
      mode: 'fibonacci', fiboTriggerLevel: '1.272', fiboReachedLevels: ['1', '1.272'], adjustedScaleFactor: 0.8,
    });
  });

  it('measures the levels from the given stop before the one of the trade', async () => {
    holding({ stopLoss: '85' });

    expect(await evaluateAt(110, { stopLoss: 90 })).toMatchObject({ canPyramid: true, fiboTriggerLevel: '1' });
    expect(await evaluateAt(110)).toMatchObject({ canPyramid: false, reason: 'Waiting for Fibonacci 1 level (115.0000)' });
  });

  it('does not use a level twice', async () => {
    holding({ usedFibonacciLevels: '1' });

    expect(await evaluateAt(110)).toMatchObject({ canPyramid: false, fiboTriggerLevel: '1.272' });
  });

  it('makes each entry smaller than the one before, more so with leverage', async () => {
    holding({ entryCount: 2 });

    expect((await evaluateAt(110)).suggestedSize).toBeCloseTo(0.64, 10);
    expect(await evaluateAt(110, { config: { ...CONFIG, leverage: 4 } })).toMatchObject({ suggestedSize: expect.closeTo(0.16, 10), adjustedScaleFactor: 0.4 });
  });
});
