import { TIME_MS, type Kline } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandleSeriesKey } from '../../klines/candle-series-key';
import type { PineStrategy } from '../../pine/types';
import { LIVE_STRATEGY } from '../constants';
import { LiveStrategyHub } from '../live-strategy-hub';

const FIRST_OPEN_TIME = Date.UTC(2026, 0, 1);
const SERIES: CandleSeriesKey = { symbol: 'BTCUSDT', interval: '1h', marketType: 'FUTURES' };
const SOURCE = `//@version=5
indicator("Close above open", overlay=true)
plot(close > open ? 1 : 0, "signal", display=display.none)
plot(low, "stopLoss", display=display.none)
`;

const openTimeOf = (index: number): number => FIRST_OPEN_TIME + index * TIME_MS.HOUR;

const candleAt = (index: number): Kline => ({
  openTime: openTimeOf(index),
  closeTime: openTimeOf(index + 1) - 1,
  open: '100',
  high: '102',
  low: '98',
  close: index % 2 === 0 ? '101' : '99',
  volume: '1',
  quoteVolume: '100',
  trades: 1,
  takerBuyBaseVolume: '0',
  takerBuyQuoteVolume: '0',
});

const strategyFrom = (source: string): PineStrategy =>
  ({ source, filePath: '', metadata: { id: 'close-above-open', name: 'Close above open' } }) as PineStrategy;

describe('LiveStrategyHub', () => {
  let stored: Kline[];
  const readClosedCandles = vi.fn(async (_key: CandleSeriesKey, { limit, lastOpenTime }: { limit: number; lastOpenTime: number }) =>
    stored.filter(({ openTime }) => openTime <= lastOpenTime).slice(-limit),
  );
  let hub: LiveStrategyHub;

  beforeEach(() => {
    readClosedCandles.mockClear();
    stored = Array.from({ length: 700 }, (_, index) => candleAt(index));
    hub = new LiveStrategyHub(readClosedCandles);
  });

  it('reads the stored candles once and then lives from the stream', async () => {
    await hub.open(SERIES, openTimeOf(599));
    hub.candleClosed(SERIES, candleAt(600));
    const candles = await hub.open(SERIES, openTimeOf(600));

    expect(candles.at(-1)?.openTime).toBe(openTimeOf(600));
    expect(readClosedCandles).toHaveBeenCalledExactlyOnceWith(SERIES, { limit: LIVE_STRATEGY.SERIES_CANDLES, lastOpenTime: openTimeOf(599) });
  });

  it('reads only what is missing when the stream lost a few candles', async () => {
    await hub.open(SERIES, openTimeOf(599));
    const candles = await hub.open(SERIES, openTimeOf(603));

    expect(readClosedCandles).toHaveBeenLastCalledWith(SERIES, { limit: 4, lastOpenTime: openTimeOf(603) });
    expect(candles.map(({ openTime }) => openTime).slice(-5)).toEqual([599, 600, 601, 602, 603].map(openTimeOf));
  });

  it('starts over when the missing candles leave a hole', async () => {
    await hub.open(SERIES, openTimeOf(599));
    stored = stored.filter(({ openTime }) => openTime !== openTimeOf(601));
    const candles = await hub.open(SERIES, openTimeOf(603));

    expect(readClosedCandles).toHaveBeenLastCalledWith(SERIES, { limit: LIVE_STRATEGY.SERIES_CANDLES, lastOpenTime: openTimeOf(603) });
    expect(candles.at(-1)?.openTime).toBe(openTimeOf(603));
  });

  it('reads the candles once for everyone who asks at the same time', async () => {
    await Promise.all([hub.open(SERIES, openTimeOf(599)), hub.open(SERIES, openTimeOf(599)), hub.open(SERIES, openTimeOf(599))]);
    expect(readClosedCandles).toHaveBeenCalledTimes(1);
  });

  it('never returns a candle newer than the one asked for', async () => {
    await hub.open(SERIES, openTimeOf(600));
    expect((await hub.open(SERIES, openTimeOf(598))).at(-1)?.openTime).toBe(openTimeOf(598));
  });

  it('says which candle came from the stream, not from storage', async () => {
    await hub.open(SERIES, openTimeOf(599));
    expect(hub.streamedOpenTime(SERIES)).toBeNull();
    hub.candleClosed(SERIES, candleAt(600));
    expect(hub.streamedOpenTime(SERIES)).toBe(openTimeOf(600));
    hub.candleClosed(SERIES, candleAt(605));
    expect(hub.streamedOpenTime(SERIES)).toBe(openTimeOf(600));
  });

  it('follows each new candle and picks up an edited strategy', async () => {
    await hub.open(SERIES, openTimeOf(599));
    expect(await hub.evaluateCandle(SERIES, strategyFrom(SOURCE), openTimeOf(599))).toMatchObject({ signal: 0, stopLoss: 98 });
    hub.candleClosed(SERIES, candleAt(600));
    expect(await hub.evaluateCandle(SERIES, strategyFrom(SOURCE), openTimeOf(600))).toMatchObject({ signal: 1 });
    const edited = strategyFrom(SOURCE.replace('plot(low,', 'plot(high,'));
    expect(await hub.evaluateCandle(SERIES, edited, openTimeOf(600))).toMatchObject({ signal: 1, stopLoss: 102 });
  });

  it('decides a candle with its own values when the next one already arrived', async () => {
    const strategy = strategyFrom(SOURCE);
    const signalAt = async (index: number) => (await hub.evaluateCandle(SERIES, strategy, openTimeOf(index))).signal;
    await hub.open(SERIES, openTimeOf(598));
    await signalAt(598);
    hub.candleClosed(SERIES, candleAt(599));
    hub.candleClosed(SERIES, candleAt(600));

    expect(await Promise.all([signalAt(599), signalAt(600), signalAt(599)])).toEqual([0, 1, 0]);
  });

  it('forgets a released series', async () => {
    await hub.open(SERIES, openTimeOf(599));
    hub.release(SERIES);
    await hub.open(SERIES, openTimeOf(599));
    expect(readClosedCandles).toHaveBeenCalledTimes(2);
  });
});
