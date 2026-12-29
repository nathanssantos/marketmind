import { describe, expect, it } from 'vitest';
import { evaluateStrategySignals, signalsFromLevels, STRATEGY_SIGNAL_RULES, type SignalCandle } from '..';

const CANDLE_MS = 4 * 60 * 60 * 1000;
const DRIFT = 0.1;
const HISTORY = STRATEGY_SIGNAL_RULES.WARMUP_CANDLES + 20;

const candleAt = (index: number, open: number, close: number, wick = 0.5): SignalCandle => ({
  openTime: index * CANDLE_MS,
  open,
  close,
  high: Math.max(open, close) + wick,
  low: Math.min(open, close) - wick,
});

const risingHistory = (): SignalCandle[] =>
  Array.from({ length: HISTORY }, (_, index) => candleAt(index, 100 + index * DRIFT, 100 + (index + 1) * DRIFT));

const append = (candles: SignalCandle[], ...bodies: number[]): SignalCandle[] =>
  bodies.reduce((all, body) => {
    const open = all.at(-1)?.close ?? 0;
    return [...all, candleAt(all.length, open, open + body)];
  }, candles);

const mirror = (candles: SignalCandle[]): SignalCandle[] =>
  candles.map(({ openTime, open, close, high, low }) => ({
    openTime,
    open: 1000 - open,
    close: 1000 - close,
    high: 1000 - low,
    low: 1000 - high,
  }));

const signalsOf = (candles: SignalCandle[], strategyId: string) =>
  evaluateStrategySignals({ candles }).signals.filter((signal) => signal.strategyId === strategyId);

const withStrongCandle = (...after: number[]) => append(risingHistory(), 5, ...after);

describe('strong candle + breakout', () => {
  it('buys at the open of the candle after a strong breakout', () => {
    const candles = withStrongCandle(0.1);
    const [signal, ...others] = signalsOf(candles, 'strong-candle-breakout');

    expect(others).toEqual([]);
    expect(signal).toMatchObject({
      direction: 'LONG',
      signalTime: HISTORY * CANDLE_MS,
      entryTime: (HISTORY + 1) * CANDLE_MS,
      entryPrice: candles[HISTORY + 1]?.open,
      takeProfit: null,
      exitReason: null,
      resultR: null,
    });
    expect(signal?.stopLoss).toBeLessThan(signal?.entryPrice ?? 0);
  });

  it('sells on the mirrored candles', () => {
    const [signal] = signalsOf(mirror(withStrongCandle(0.1)), 'strong-candle-breakout');
    expect(signal).toMatchObject({ direction: 'SHORT', signalTime: HISTORY * CANDLE_MS });
    expect(signal?.stopLoss).toBeGreaterThan(signal?.entryPrice ?? 0);
  });

  it('ignores a strong candle that stays under the recent high', () => {
    const candles = withStrongCandle(0.1);
    const spike = candles[HISTORY - 5];
    if (spike) spike.high = 1000;
    expect(signalsOf(candles, 'strong-candle-breakout')).toEqual([]);
  });

  it('waits for the next candle before reporting a signal', () => {
    expect(signalsOf(withStrongCandle(), 'strong-candle-breakout')).toEqual([]);
  });

  it('leaves at the open when the price gaps through the stop', () => {
    const candles = withStrongCandle(0.1);
    const gapped = [...candles, candleAt(candles.length, 80, 79)];
    const [signal] = signalsOf(gapped, 'strong-candle-breakout');
    expect(signal).toMatchObject({ exitReason: 'stop', exitPrice: 80 });
    expect(signal?.resultR).toBeLessThan(-1);
  });

  it('leaves by time after the holding limit', () => {
    const flat = Array.from({ length: STRATEGY_SIGNAL_RULES.MAX_HOLD_CANDLES + 5 }, () => 0.01);
    const [signal] = signalsOf(withStrongCandle(...flat), 'strong-candle-breakout');
    expect(signal).toMatchObject({
      exitReason: 'time',
      exitTime: (HISTORY + STRATEGY_SIGNAL_RULES.MAX_HOLD_CANDLES) * CANDLE_MS,
    });
  });
});

describe('three candles in a row', () => {
  it('takes profit at twice the risk', () => {
    const [signal] = signalsOf(append(risingHistory(), 2, 2, 2, 0.1, 30), 'three-candle-momentum');
    expect(signal).toMatchObject({ direction: 'LONG', exitReason: 'target' });
    expect(signal?.resultR).toBeCloseTo(2);
  });
});

describe('arming price', () => {
  const candles = risingHistory();
  const last = candles.at(-1);
  const forming = candleAt(HISTORY, last?.close ?? 0, last?.close ?? 0);
  const armedLong = evaluateStrategySignals({ candles, formingCandle: forming }).arming.find(
    ({ strategyId, direction }) => strategyId === 'strong-candle-breakout' && direction === 'LONG',
  );

  const signalsWhenClosingAt = (close: number) => {
    const closed = { ...forming, close, high: Math.max(forming.high, close) };
    return signalsOf([...candles, closed, candleAt(HISTORY + 1, close, close)], 'strong-candle-breakout');
  };

  it('is above the market and inside a reachable range', () => {
    expect(armedLong?.closePrice).toBeGreaterThan(forming.close);
    expect(armedLong?.closePrice).toBeLessThan(forming.close + 10);
  });

  it('gives a signal just above it and none just below it', () => {
    const price = armedLong?.closePrice ?? 0;
    expect(signalsWhenClosingAt(price * 1.0001)).toHaveLength(1);
    expect(signalsWhenClosingAt(price * 0.9999)).toEqual([]);
  });

  it('disappears while a trade in the same direction is open', () => {
    const open = withStrongCandle(0.1);
    const next = candleAt(open.length, open.at(-1)?.close ?? 0, open.at(-1)?.close ?? 0);
    const { arming } = evaluateStrategySignals({ candles: open, formingCandle: next });
    expect(arming.filter(({ strategyId, direction }) => strategyId === 'strong-candle-breakout' && direction === 'LONG')).toEqual([]);
  });
});

describe('signalsFromLevels', () => {
  const candles = [candleAt(0, 100, 100), candleAt(1, 100, 101), candleAt(2, 101, 102), candleAt(3, 102, 110)];
  const run = {
    strategyId: 'daily',
    direction: 'LONG' as const,
    candles,
    maxHoldCandles: 30,
    exitIndexes: new Set<number>(),
  };

  it('uses the levels given by the strategy', () => {
    const [signal] = signalsFromLevels({ ...run, levels: [{ index: 0, stopLoss: 95, takeProfit: 105 }] });
    expect(signal).toMatchObject({ entryPrice: 100, exitReason: 'target', exitPrice: 105, resultR: 1 });
  });

  it('counts the stop first when one candle touches both levels', () => {
    const wide = candles.map((candle) => ({ ...candle, high: 200, low: 1 }));
    const [signal] = signalsFromLevels({ ...run, candles: wide, levels: [{ index: 0, stopLoss: 95, takeProfit: 105 }] });
    expect(signal).toMatchObject({ exitReason: 'stop', resultR: -1 });
  });

  it('leaves at the close of the candle with an exit signal', () => {
    const [signal] = signalsFromLevels({
      ...run,
      levels: [{ index: 0, stopLoss: 95, takeProfit: null }],
      exitIndexes: new Set([2]),
    });
    expect(signal).toMatchObject({ exitReason: 'signal', exitPrice: 102 });
  });

  it('skips a signal whose next candle opens beyond the stop', () => {
    expect(signalsFromLevels({ ...run, levels: [{ index: 0, stopLoss: 100.5, takeProfit: 120 }] })).toEqual([]);
  });

  it('ignores a new signal while the previous trade is open', () => {
    const levels = [
      { index: 0, stopLoss: 50, takeProfit: null },
      { index: 1, stopLoss: 50, takeProfit: null },
    ];
    expect(signalsFromLevels({ ...run, levels })).toHaveLength(1);
  });
});
