import type { BacktestConfig, BacktestResult, Kline, TradingSetup } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SetupDetectionService } from '../../setup-detection/SetupDetectionService';
import { BacktestEngine } from '../BacktestEngine';
import { createMockBacktestConfig, FLAT_PRICE, flatKlines } from './helpers/mockData';

vi.mock('../../binance/binance-historical', () => ({
  fetchFuturesKlinesFromAPI: vi.fn(),
  fetchHistoricalKlinesFromAPI: vi.fn(),
  smartBackfillKlines: vi.fn().mockResolvedValue({ totalInDb: 0, downloaded: 0, gaps: 0, alreadyComplete: false }),
}));

vi.mock('../../../db', () => ({ db: { query: { klines: { findMany: vi.fn().mockResolvedValue([]) } } } }));

const STOP_LOSS = 98;
const TAKE_PROFIT = 110;
const BELOW_THE_STOP = { low: '97' };
const ABOVE_THE_TARGET = { high: '111' };

const setupAt = (klines: Kline[], index: number, overrides: Partial<TradingSetup> = {}): TradingSetup => ({
  id: `setup-${index}`,
  type: 'repeated',
  direction: 'LONG',
  openTime: klines[index]?.openTime ?? 0,
  entryPrice: FLAT_PRICE,
  stopLoss: STOP_LOSS,
  takeProfit: TAKE_PROFIT,
  confidence: 90,
  ...overrides,
}) as TradingSetup;

const levelsOfTheSetup = { stopLossPercent: undefined, takeProfitPercent: undefined, minConfidence: 0 };

const runWith = (setups: TradingSetup[], klines: Kline[], overrides: Partial<BacktestConfig> = {}): Promise<BacktestResult> => {
  vi.spyOn(SetupDetectionService.prototype, 'detectSetupsWithExitSignals').mockResolvedValueOnce({ setups, exitSignalsMap: new Map() });
  return new BacktestEngine().run(createMockBacktestConfig({ ...levelsOfTheSetup, ...overrides }), klines);
};

const TWO_TARGETS_AND_TWO_STOPS = flatKlines(100, {
  52: ABOVE_THE_TARGET, 62: BELOW_THE_STOP, 72: ABOVE_THE_TARGET, 82: BELOW_THE_STOP,
});
const FOUR_SETUPS = [50, 60, 70, 80].map((index) => setupAt(TWO_TARGETS_AND_TWO_STOPS, index));

const sumOf = (values: number[]): number => values.reduce((sum, value) => sum + value, 0);

describe('BacktestEngine', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('closes each trade at the level the price reached first', async () => {
    const { status, trades } = await runWith(FOUR_SETUPS, TWO_TARGETS_AND_TWO_STOPS);

    expect(status).toBe('COMPLETED');
    expect(trades.map(({ setupId, exitReason }) => [setupId, exitReason])).toEqual([
      ['setup-50', 'TAKE_PROFIT'], ['setup-60', 'STOP_LOSS'], ['setup-70', 'TAKE_PROFIT'], ['setup-80', 'STOP_LOSS'],
    ]);
  });

  it('counts wins and losses before the fees and the total after them', async () => {
    const { metrics, trades } = await runWith(FOUR_SETUPS, TWO_TARGETS_AND_TWO_STOPS);
    const results = trades.map(({ pnl = 0 }) => pnl);
    const won = sumOf(results.filter((result) => result > 0));
    const lost = sumOf(results.filter((result) => result < 0));

    expect(metrics).toMatchObject({ totalTrades: 4, winningTrades: 2, losingTrades: 2, winRate: 50 });
    expect(metrics.profitFactor).toBeCloseTo(won / Math.abs(lost));
    expect(metrics.totalPnl).toBeCloseTo(sumOf(trades.map(({ netPnl = 0 }) => netPnl)));
    expect(metrics.totalPnl).toBeLessThan(metrics.totalGrossPnl);
    expect(metrics.maxDrawdown).toBeGreaterThan(0);
    expect(metrics.sharpeRatio).toEqual(expect.any(Number));
  });

  it('charges the commission on the entry and on the exit', async () => {
    const commission = 0.001;
    const { trades } = await runWith(FOUR_SETUPS, TWO_TARGETS_AND_TWO_STOPS, { commission });

    for (const { commission: charged, entryPrice, exitPrice = 0, quantity, pnl = 0, netPnl = 0 } of trades) {
      expect(charged).toBeCloseTo((entryPrice + exitPrice) * quantity * commission);
      expect(netPnl).toBeCloseTo(pnl - charged);
    }
  });

  it('draws the equity from the initial capital to the capital plus the result', async () => {
    const initialCapital = 5000;
    const { equityCurve, metrics, trades } = await runWith(FOUR_SETUPS, TWO_TARGETS_AND_TWO_STOPS, { initialCapital });

    expect(equityCurve.length).toBeGreaterThanOrEqual(trades.length);
    expect(equityCurve[0]?.equity).toBe(initialCapital);
    expect(equityCurve.at(-1)?.equity).toBeCloseTo(initialCapital + metrics.totalPnl);
  });

  it('has a profit factor below one when every trade loses', async () => {
    const klines = flatKlines(80, { 52: BELOW_THE_STOP, 62: BELOW_THE_STOP });
    const { metrics } = await runWith([50, 60].map((index) => setupAt(klines, index)), klines);

    expect(metrics).toMatchObject({ winningTrades: 0, losingTrades: 2, winRate: 0 });
    expect(metrics.profitFactor).toBeLessThan(1);
    expect(metrics.totalPnl).toBeLessThan(0);
  });

  it('leaves out a setup below the minimum confidence', async () => {
    const klines = flatKlines(80);
    const setups = [setupAt(klines, 50, { confidence: 69 }), setupAt(klines, 60, { confidence: 70 })];

    const { trades } = await runWith(setups, klines, { minConfidence: 70 });

    expect(trades.map(({ setupId }) => setupId)).toEqual(['setup-60']);
  });

  it('skips a signal of the candle the last trade closed in, not the later ones', async () => {
    const klines = flatKlines(60, { 52: BELOW_THE_STOP });
    const setups = [50, 52, 53].map((index) => setupAt(klines, index));

    const { trades } = await runWith(setups, klines, { useCooldown: true, cooldownMinutes: 60 });

    expect(trades.map(({ setupId }) => setupId)).toEqual(['setup-50', 'setup-53']);
  });

  it('has nothing to measure when no setup is found', async () => {
    const { metrics, trades } = await runWith([], flatKlines(60));

    expect(trades).toEqual([]);
    expect(metrics).toMatchObject({ totalTrades: 0, totalPnl: 0, winRate: 0 });
  });

  it('fails when the period has no candles', async () => {
    await expect(new BacktestEngine().run(createMockBacktestConfig(), [])).rejects.toMatchObject({ code: 'INTERNAL_SERVER_ERROR' });
  });
});
