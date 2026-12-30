import { evaluateStrategySignals } from '@marketmind/trading-core';
import { TIME_MS, type Kline } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { LiveStrategyHub } from '../../live-strategy/live-strategy-hub';
import { CODED_STRATEGIES } from '../coded-strategies';
import { toSignalCandle } from '../pine-klines';
import { PineStrategyRunner } from '../PineStrategyRunner';

const INTERVAL_MS = 4 * TIME_MS.HOUR;
const SERIES = { symbol: 'BTCUSDT', interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' } as const;
const COUNT = 2_500;
const NO_THRESHOLDS = { minConfidence: 0, minRiskReward: 0 };

const waveOfCandles = (count: number): Kline[] => {
  let price = 100;
  let seed = 11;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  return Array.from({ length: count }, (_, index) => {
    const open = price;
    const close = open * (1 + (random() - 0.5) * 0.04 + Math.sin(index / 50) * 0.004);
    price = close;
    return {
      openTime: index * INTERVAL_MS,
      closeTime: (index + 1) * INTERVAL_MS - 1,
      open: String(open),
      high: String(Math.max(open, close) * (1 + random() * 0.004)),
      low: String(Math.min(open, close) * (1 - random() * 0.004)),
      close: String(close),
      volume: '1',
      quoteVolume: '0',
      trades: 1,
      takerBuyBaseVolume: '0',
      takerBuyQuoteVolume: '0',
    };
  });
};

describe.each(CODED_STRATEGIES)('$metadata.id', (strategy) => {
  const klines = waveOfCandles(COUNT);
  const detect = () => new PineStrategyRunner().detectSignals(strategy, klines, NO_THRESHOLDS);

  it('gives the robot and the backtest every signal the chart draws', async () => {
    const detected = new Set((await detect()).map(({ setup }) => `${setup?.openTime}:${setup?.direction}`));
    const drawn = evaluateStrategySignals({ candles: klines.map(toSignalCandle) }).signals.filter(({ strategyId }) => strategyId === strategy.metadata.id);

    expect(drawn.length).toBeGreaterThan(5);
    expect(new Set(drawn.map(({ direction }) => direction))).toEqual(new Set(['LONG', 'SHORT']));
    expect(drawn.filter(({ signalTime, direction }) => !detected.has(`${signalTime}:${direction}`))).toEqual([]);
  });

  it('puts the stop on the losing side and the target on the winning side', async () => {
    for (const { setup } of await detect()) {
      const winning = setup!.direction === 'LONG' ? 1 : -1;
      expect((setup!.entryPrice - setup!.stopLoss!) * winning).toBeGreaterThan(0);
      if (setup!.takeProfit !== undefined) expect((setup!.takeProfit - setup!.entryPrice) * winning).toBeGreaterThan(0);
    }
  });

  it('answers the same for the last candle in the live engine', async () => {
    const { triggerKlineIndex, setup } = (await detect()).at(-1)!;
    const history = klines.slice(0, triggerKlineIndex! + 1);
    const hub = new LiveStrategyHub(() => Promise.resolve(history));
    await hub.open(SERIES, history.at(-1)!.openTime);

    const plots = await hub.evaluateCandle(SERIES, strategy, history.at(-1)!.openTime);
    expect(plots.signal).toBe(setup!.direction === 'LONG' ? 1 : -1);
    expect(plots.stopLoss).toBeCloseTo(setup!.stopLoss!, 8);
  });
});
