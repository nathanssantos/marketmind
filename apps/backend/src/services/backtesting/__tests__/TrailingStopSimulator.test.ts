import type { Kline } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { TIME_MS } from '../../../constants';
import { GranularPriceIndex } from '../trailing-stop-backtest/GranularPriceIndex';
import { TrailingStopSimulator, type TrailingStopSimulatorConfig } from '../trailing-stop-backtest/TrailingStopSimulator';
import type { BacktestTradeSetup, DirectionalTrailingConfig } from '../trailing-stop-backtest/types';

const ENTRY_PRICE = 100;
const PRICE_DECIMALS = 6;

const candleAt = (index: number, price: number): Kline => ({
  openTime: index * TIME_MS.MINUTE,
  closeTime: (index + 1) * TIME_MS.MINUTE - 1,
  open: String(price),
  high: String(price),
  low: String(price),
  close: String(price),
  volume: '1',
  quoteVolume: '1',
  trades: 1,
  takerBuyBaseVolume: '1',
  takerBuyQuoteVolume: '1',
});

const LONG_TRADE: BacktestTradeSetup = {
  id: 'trade',
  symbol: 'BTCUSDT',
  side: 'LONG',
  entryPrice: ENTRY_PRICE,
  entryTime: 0,
  stopLoss: 95,
  takeProfit: 120,
  quantity: 1,
  atr: 4,
};

interface SimulationOptions {
  prices: number[];
  trade?: Partial<BacktestTradeSetup>;
  trailing?: Partial<DirectionalTrailingConfig>;
  config?: Partial<TrailingStopSimulatorConfig>;
}

const simulate = ({ prices, trade, trailing, config }: SimulationOptions) => {
  const direction: DirectionalTrailingConfig = { activationPercent: 90, distancePercent: 95, atrMultiplier: 2, ...trailing };
  const simulator = new TrailingStopSimulator(
    {
      trailingStopEnabled: true,
      long: direction,
      short: direction,
      useAdaptiveTrailing: false,
      marketType: 'FUTURES',
      useBnbDiscount: false,
      vipLevel: 0,
      ...config,
    },
    new GranularPriceIndex(prices.map((price, index) => candleAt(index, price))),
  );
  return simulator.simulateTrade({ ...LONG_TRADE, ...trade });
};

describe('TrailingStopSimulator', () => {
  it.each([
    { useAdaptiveTrailing: false, stop: 111 },
    { useAdaptiveTrailing: true, stop: 105 },
  ])('trails at $stop with adaptive trailing $useAdaptiveTrailing, like the live service', ({ useAdaptiveTrailing, stop }) => {
    const { trailingState } = simulate({ prices: [100, 119], config: { useAdaptiveTrailing } });

    expect(trailingState.currentStopLoss).toBeCloseTo(stop, PRICE_DECIMALS);
  });

  it('scales the offset with volatility', () => {
    const { trailingState } = simulate({ prices: [100, 119], trailing: { distancePercent: 10, stopOffsetPercent: 0.002 } });

    expect(trailingState.currentStopLoss).toBeCloseTo(117.1 * (1 - (0.002 * (4 / 119)) / 0.005), PRICE_DECIMALS);
  });

  it('exits past the entry and its fees once trailing started', () => {
    const { exitReason, exitPrice } = simulate({
      prices: [100, 100.285, 100],
      trade: { stopLoss: 99.7, takeProfit: 100.3, atr: 0.3 },
      trailing: { distancePercent: 60, stopOffsetPercent: 0.002 },
    });

    expect(exitReason).toBe('TRAILING_STOP');
    expect(exitPrice).toBeCloseTo(100.10005, PRICE_DECIMALS);
  });

  it('never moves the stop back when the offset lands below it', () => {
    const { trailingState } = simulate({ prices: [119], trade: { stopLoss: 116 }, trailing: { distancePercent: 10, stopOffsetPercent: 0.02 } });

    expect(trailingState.currentStopLoss).toBe(116);
  });
});
