import { STRATEGY_SIGNAL_RULES } from '@marketmind/trading-core';
import { getNextOpenTime, type StrategySignalInterval } from '@marketmind/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as BinanceHistorical from '../../services/binance/binance-historical';
import type * as KlinePrefetch from '../../services/klines/kline-prefetch';
import type * as Websocket from '../../services/websocket';

const mocks = vi.hoisted(() => ({
  fetchFutures: vi.fn(),
  fetchSpot: vi.fn(),
  prefetch: vi.fn(),
  emitSetupDetected: vi.fn(),
  connectedUsers: new Set<string>(),
}));

vi.mock('../../services/binance/binance-historical', async (importOriginal) => ({
  ...(await importOriginal<typeof BinanceHistorical>()),
  fetchFuturesKlinesFromAPI: mocks.fetchFutures,
  fetchHistoricalKlinesFromAPI: mocks.fetchSpot,
}));
vi.mock('../../services/klines/kline-prefetch', async (importOriginal) => ({
  ...(await importOriginal<typeof KlinePrefetch>()),
  prefetchKlines: mocks.prefetch,
}));
vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof Websocket>()),
  getWebSocketService: () => ({
    hasUserConnected: (userId: string) => mocks.connectedUsers.has(userId),
    emitSetupDetected: mocks.emitSetupDetected,
  }),
}));

import { klines } from '../../db/schema';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { createAuthenticatedUser } from '../helpers/test-fixtures';
import {
  checkStrategySignalAlerts,
  clearStrategySignalsCache,
  getStrategySignals,
  stopStrategySignalAlerts,
  type StrategySignalsRequest,
} from '../../services/strategy-signals';

const CANDLE_MS = 4 * 60 * 60 * 1000;
const FIRST_OPEN_TIME = Date.UTC(2026, 0, 1);
const HISTORY = STRATEGY_SIGNAL_RULES.WARMUP_CANDLES + 20;
const STRONG_BODY = 5;
const STRATEGY = 'strong-candle-breakout';

const openTimeOf = (index: number): number => FIRST_OPEN_TIME + index * CANDLE_MS;

const candleAt = (index: number, open: number, close: number) => ({
  openTime: openTimeOf(index),
  closeTime: openTimeOf(index + 1) - 1,
  open: String(open),
  close: String(close),
  high: String(Math.max(open, close) + 0.5),
  low: String(Math.min(open, close) - 0.5),
  volume: '1',
});

const priceAt = (index: number): number => 100 + index * 0.1;
const fallingBeforeTheSignal = candleAt(HISTORY - 1, priceAt(HISTORY), priceAt(HISTORY - 1));
const history = [
  ...Array.from({ length: HISTORY - 1 }, (_, index) => candleAt(index, priceAt(index), priceAt(index + 1))),
  fallingBeforeTheSignal,
];
const strong = candleAt(HISTORY, priceAt(HISTORY), priceAt(HISTORY) + STRONG_BODY);
const afterStrong = candleAt(HISTORY + 1, priceAt(HISTORY) + STRONG_BODY, priceAt(HISTORY) + STRONG_BODY);
const justAfterTheClose = openTimeOf(HISTORY + 1) + 5_000;

const store = async (
  candles: typeof history,
  marketType: 'FUTURES' | 'SPOT' = 'FUTURES',
  interval: StrategySignalInterval = '4h',
) =>
  getTestDatabase().insert(klines).values(
    candles.map((candle) => ({
      ...candle,
      symbol: 'BTCUSDT',
      interval,
      marketType,
      openTime: new Date(candle.openTime),
      closeTime: new Date(candle.closeTime),
    })),
  );

const request: StrategySignalsRequest = {
  symbol: 'BTCUSDT',
  interval: '4h',
  marketType: 'FUTURES',
  strategyIds: [STRATEGY],
};

describe('strategy signals', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    await getTestDatabase().delete(klines);
    clearStrategySignalsCache();
    stopStrategySignalAlerts();
    vi.clearAllMocks();
    mocks.connectedUsers.clear();
    mocks.prefetch.mockResolvedValue({ success: true });
    mocks.fetchSpot.mockResolvedValue([]);
    mocks.fetchFutures.mockImplementation((symbol: string) =>
      Promise.resolve(symbol === 'BTCUSDT' ? [strong, afterStrong] : []),
    );
  });

  it('joins the stored history with the latest candles and reports the new signal', async () => {
    await store(history);
    const { signals, formingOpenTime } = await getStrategySignals(request, justAfterTheClose);
    expect(formingOpenTime).toBe(afterStrong.openTime);
    expect(signals).toEqual([
      expect.objectContaining({ strategyId: STRATEGY, signalTime: strong.openTime, entryTime: afterStrong.openTime }),
    ]);
  });

  it('does not treat the forming candle as a closed one', async () => {
    await store(history);
    mocks.fetchFutures.mockResolvedValue([strong]);
    const { signals, arming } = await getStrategySignals(request, openTimeOf(HISTORY) + 5_000);
    expect(signals).toEqual([]);
    expect(arming.map(({ direction }) => direction)).toEqual(['LONG', 'SHORT']);
  });

  it.each<StrategySignalInterval>(['1m', '15m', '1h', '1d', '1w', '1M'])('finds the signal on the %s chart too', async (interval) => {
    const firstOpenTime = Date.UTC(1999, 10, 1);
    const openTimes = [firstOpenTime];
    while (openTimes.length < HISTORY + 3) openTimes.push(getNextOpenTime(openTimes.at(-1)!, interval));
    const onInterval = [...history, strong, afterStrong].map((candle, index) => ({
      ...candle,
      openTime: openTimes[index]!,
      closeTime: openTimes[index + 1]! - 1,
    }));
    await store(onInterval.slice(0, HISTORY), 'FUTURES', interval);
    mocks.fetchFutures.mockResolvedValue(onInterval.slice(HISTORY));

    const { signals } = await getStrategySignals({ ...request, interval }, openTimes[HISTORY + 1]! + 5_000);
    expect(signals).toEqual([
      expect.objectContaining({ signalTime: openTimes[HISTORY], entryTime: openTimes[HISTORY + 1] }),
    ]);
    const { user, session } = await createAuthenticatedUser();
    await expect(
      createAuthenticatedCaller(user, session).strategySignals.list({ ...request, interval, strategyIds: [] }),
    ).resolves.toMatchObject({ signals: [] });
  });

  it('does not download the whole gap when the stored history is old', async () => {
    await store(history.map((candle) => ({ ...candle, openTime: candle.openTime - 5 * 365 * 86_400_000, closeTime: candle.closeTime - 5 * 365 * 86_400_000 })));
    mocks.fetchFutures.mockResolvedValue([]);
    await getStrategySignals(request, justAfterTheClose);
    const [, , from] = mocks.fetchFutures.mock.calls[0] as [string, string, Date];
    expect(justAfterTheClose - from.getTime()).toBeLessThan(4_700 * CANDLE_MS);
  });

  it('ignores the history before a missing candle', async () => {
    await store(history.filter((_, index) => index !== HISTORY - 10));
    expect(await getStrategySignals(request, justAfterTheClose)).toMatchObject({ signals: [], arming: [] });
  });

  it('reads spot candles for a spot chart', async () => {
    await store(history, 'SPOT');
    mocks.fetchSpot.mockResolvedValue([strong, afterStrong]);
    const { signals } = await getStrategySignals({ ...request, marketType: 'SPOT' }, justAfterTheClose);
    expect(signals).toHaveLength(1);
    expect(mocks.fetchFutures).not.toHaveBeenCalled();
  });

  it('returns only the strategies that were asked for', async () => {
    await store(history);
    const { signals } = await getStrategySignals({ ...request, strategyIds: ['three-candle-momentum'] }, justAfterTheClose);
    expect(signals).toEqual([]);
  });

  it('tries again after a failed read', async () => {
    await store(history);
    mocks.fetchFutures.mockRejectedValueOnce(new Error('network down'));
    await expect(getStrategySignals(request, justAfterTheClose)).rejects.toThrow('network down');
    expect((await getStrategySignals(request, justAfterTheClose)).signals).toHaveLength(1);
  });

  it('lists both new strategies first, each with the timeframe it was tested on', async () => {
    const { user, session } = await createAuthenticatedUser();
    const catalog = await createAuthenticatedCaller(user, session).strategySignals.catalog();
    expect(catalog.slice(0, 2).map(({ id }) => id)).toEqual([STRATEGY, 'three-candle-momentum']);
    expect(catalog[0]?.testedTimeframes).toEqual(['4h']);
    expect(catalog.length).toBeGreaterThan(2);
    expect(catalog.slice(2).every(({ testedTimeframes }) => testedTimeframes.includes('1d'))).toBe(true);
  });

  describe('alerts', () => {
    it('sends each new signal once to every connected user', async () => {
      await store(history);
      const { user } = await createAuthenticatedUser();
      await createAuthenticatedUser({ email: 'offline@example.com' });
      mocks.connectedUsers.add(user.id);

      await checkStrategySignalAlerts(justAfterTheClose);
      await checkStrategySignalAlerts(justAfterTheClose + 60_000);

      expect(mocks.emitSetupDetected).toHaveBeenCalledTimes(1);
      expect(mocks.emitSetupDetected).toHaveBeenCalledWith(
        user.id,
        expect.objectContaining({
          symbol: 'BTCUSDT',
          setup: expect.objectContaining({ setupType: STRATEGY, direction: 'LONG' }),
        }),
      );
    });

    it('waits for the user to connect', async () => {
      await store(history);
      const { user } = await createAuthenticatedUser();
      await checkStrategySignalAlerts(justAfterTheClose);
      expect(mocks.emitSetupDetected).not.toHaveBeenCalled();

      mocks.connectedUsers.add(user.id);
      await checkStrategySignalAlerts(justAfterTheClose + 60_000);
      expect(mocks.emitSetupDetected).toHaveBeenCalledTimes(1);
    });

    it('sends the alert on the next check after a failed read', async () => {
      await store(history);
      const { user } = await createAuthenticatedUser();
      mocks.connectedUsers.add(user.id);
      mocks.fetchFutures.mockRejectedValueOnce(new Error('network down'));

      await checkStrategySignalAlerts(justAfterTheClose);
      expect(mocks.emitSetupDetected).not.toHaveBeenCalled();
      await checkStrategySignalAlerts(justAfterTheClose + 60_000);
      expect(mocks.emitSetupDetected).toHaveBeenCalledTimes(1);
    });

    it('stays quiet about a signal from an earlier candle', async () => {
      await store([...history, strong, afterStrong]);
      const { user } = await createAuthenticatedUser();
      mocks.connectedUsers.add(user.id);
      const later = candleAt(HISTORY + 2, Number(afterStrong.close), Number(afterStrong.close));
      mocks.fetchFutures.mockImplementation((symbol: string) => Promise.resolve(symbol === 'BTCUSDT' ? [later] : []));

      await checkStrategySignalAlerts(openTimeOf(HISTORY + 2) + 5_000);
      expect(mocks.emitSetupDetected).not.toHaveBeenCalled();
    });
  });
});
