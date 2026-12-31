import { describe, expect, it, vi } from 'vitest';
import { PineStrategyLoader } from '../../pine/PineStrategyLoader';
import { createMockBacktestConfig, FLAT_PRICE, flatKlines } from './helpers/mockData';

const { loadBacktestStrategies } = vi.hoisted(() => ({ loadBacktestStrategies: vi.fn() }));
vi.mock('../backtest-strategies', () => ({ loadBacktestStrategies }));

import { BacktestEngine } from '../BacktestEngine';

const REFUSED_SIGNAL = 80;
const ACCEPTED_SIGNAL = 90;
const EXIT_SIGNAL = 95;

const klines = flatKlines(120);

const strategy = new PineStrategyLoader([]).loadFromString(`
//@version=5
indicator('Exit test', overlay=true)
isRefused = bar_index == ${REFUSED_SIGNAL}
isAccepted = bar_index == ${ACCEPTED_SIGNAL}
plot(isRefused or isAccepted ? 1 : 0, 'signal', display=display.none)
plot(${FLAT_PRICE * 0.95}, 'stopLoss', display=display.none)
plot(${FLAT_PRICE * 1.1}, 'takeProfit', display=display.none)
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
