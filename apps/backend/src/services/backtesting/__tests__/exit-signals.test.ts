import type { Kline } from '@marketmind/types';
import { describe, expect, it, vi } from 'vitest';
import { PineStrategyLoader } from '../../pine/PineStrategyLoader';
import { createMockBacktestConfig } from './helpers/mockData';

const { loadBacktestStrategies } = vi.hoisted(() => ({ loadBacktestStrategies: vi.fn() }));
vi.mock('../backtest-strategies', () => ({ loadBacktestStrategies }));

import { BacktestEngine } from '../BacktestEngine';

const PRICE = 100;
const REFUSED_SIGNAL = 80;
const ACCEPTED_SIGNAL = 90;
const EXIT_SIGNAL = 95;

const klines: Kline[] = Array.from({ length: 120 }, (_, index) => ({
  openTime: Date.UTC(2024, 0, 1, index),
  closeTime: Date.UTC(2024, 0, 1, index + 1) - 1,
  open: String(PRICE),
  high: String(PRICE + 0.5),
  low: String(PRICE - 0.5),
  close: String(PRICE),
  volume: '1000',
  quoteVolume: '100000',
  trades: 10,
  takerBuyBaseVolume: '500',
  takerBuyQuoteVolume: '50000',
}));

const strategy = new PineStrategyLoader([]).loadFromString(`
//@version=5
indicator('Exit test', overlay=true)
isRefused = bar_index == ${REFUSED_SIGNAL}
isAccepted = bar_index == ${ACCEPTED_SIGNAL}
plot(isRefused or isAccepted ? 1 : 0, 'signal', display=display.none)
plot(${PRICE * 0.95}, 'stopLoss', display=display.none)
plot(${PRICE * 1.1}, 'takeProfit', display=display.none)
plot(isRefused ? 10 : 90, 'confidence', display=display.none)
plot(bar_index >= ${EXIT_SIGNAL} ? 1 : na, 'exitSignal', display=display.none)
`, 'exit-test');

describe('exit signals of a strategy in the backtest', () => {
  it('closes the trade on the exit signal when the first signal of the period was refused', async () => {
    loadBacktestStrategies.mockResolvedValue([strategy]);
    const { trades } = await new BacktestEngine().run(createMockBacktestConfig({
      setupTypes: [strategy.metadata.id],
      startDate: new Date(klines[0]?.openTime ?? 0).toISOString(),
      minConfidence: 0,
      stopLossPercent: undefined,
      takeProfitPercent: undefined,
    }), klines);

    expect(trades.map(({ exitReason }) => exitReason)).toEqual(['EXIT_CONDITION']);
    expect(trades[0]?.exitTime).toBe(new Date(klines[EXIT_SIGNAL]?.openTime ?? 0).toISOString());
  });
});
