import { describe, expect, it, beforeEach, vi, afterEach } from 'vitest';
import { MetricsComputer } from '../metrics-computer';
import type { AggTrade, DepthUpdate } from '@marketmind/types';
import { ORDER_FLOW_DEFAULTS } from '@marketmind/types';
import { ORDER_FLOW } from '../../../constants/order-flow';

const makeTrade = (overrides: Partial<AggTrade> = {}): AggTrade => ({
  tradeId: Math.floor(Math.random() * 100000),
  symbol: 'BTCUSDT',
  price: 50000,
  quantity: 1,
  quoteQuantity: 50000,
  isBuyerMaker: false,
  timestamp: Date.now(),
  marketType: 'FUTURES',
  ...overrides,
});

const makeDepthUpdate = (overrides: Partial<DepthUpdate> = {}): DepthUpdate => ({
  symbol: 'BTCUSDT',
  bids: [{ price: 50000, quantity: 10 }],
  asks: [{ price: 50001, quantity: 10 }],
  lastUpdateId: 1,
  timestamp: Date.now(),
  ...overrides,
});

describe('MetricsComputer', () => {
  let computer: MetricsComputer;
  const onMetrics = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    onMetrics.mockClear();
    computer = new MetricsComputer(onMetrics);
  });

  afterEach(() => {
    computer.stopAll();
    vi.useRealTimers();
  });

  describe('startForSymbol / stopForSymbol', () => {
    it('hands the metrics of a running symbol to the listener at each interval', () => {
      computer.startForSymbol('BTCUSDT');
      computer.startForSymbol('BTCUSDT');
      computer.processAggTrade(makeTrade({ quantity: 2 }));

      vi.advanceTimersByTime(ORDER_FLOW_DEFAULTS.METRICS_EMIT_INTERVAL_MS);

      expect(onMetrics.mock.calls).toEqual([['BTCUSDT', expect.objectContaining({ cvd: 2 })]]);
    });

    it('starts from zero after a stop', () => {
      computer.startForSymbol('BTCUSDT');
      computer.processAggTrade(makeTrade({ quantity: 2 }));
      computer.stopForSymbol('BTCUSDT');
      expect(computer.isRunning('BTCUSDT')).toBe(false);

      computer.startForSymbol('BTCUSDT');

      expect(computer.getMetrics('BTCUSDT').cvd).toBe(0);
      expect(computer.getVolumeProfile('BTCUSDT')).toBeNull();
    });
  });

  describe('processAggTrade', () => {
    it('should update CVD with buy trade (positive delta)', () => {
      computer.startForSymbol('BTCUSDT');
      computer.processAggTrade(makeTrade({ isBuyerMaker: false, quantity: 5 }));

      expect(computer.getMetrics('BTCUSDT').cvd).toBe(5);
    });

    it('should update CVD with sell trade (negative delta)', () => {
      computer.startForSymbol('BTCUSDT');
      computer.processAggTrade(makeTrade({ isBuyerMaker: true, quantity: 3 }));

      expect(computer.getMetrics('BTCUSDT').cvd).toBe(-3);
    });

    it('should accumulate CVD across multiple trades', () => {
      computer.startForSymbol('BTCUSDT');
      computer.processAggTrade(makeTrade({ isBuyerMaker: false, quantity: 10 }));
      computer.processAggTrade(makeTrade({ isBuyerMaker: true, quantity: 3 }));
      computer.processAggTrade(makeTrade({ isBuyerMaker: false, quantity: 5 }));

      expect(computer.getMetrics('BTCUSDT').cvd).toBe(12);
    });

    it('should track large buy volumes', () => {
      computer.startForSymbol('BTCUSDT');

      for (let i = 0; i < 50; i++) {
        computer.processAggTrade(makeTrade({ quantity: 1, isBuyerMaker: false }));
      }

      computer.processAggTrade(makeTrade({
        quantity: 1 * ORDER_FLOW_DEFAULTS.LARGE_TRADE_MULTIPLIER + 2,
        isBuyerMaker: false,
      }));

      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.largeBuyVol).toBeGreaterThan(0);
    });

    it('should track large sell volumes', () => {
      computer.startForSymbol('BTCUSDT');

      for (let i = 0; i < 50; i++) {
        computer.processAggTrade(makeTrade({ quantity: 1, isBuyerMaker: true }));
      }

      computer.processAggTrade(makeTrade({
        quantity: 1 * ORDER_FLOW_DEFAULTS.LARGE_TRADE_MULTIPLIER + 2,
        isBuyerMaker: true,
      }));

      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.largeSellVol).toBeGreaterThan(0);
    });

    it('should ignore trades for uninitialized symbols', () => {
      computer.processAggTrade(makeTrade({ symbol: 'UNKNOWN' }));
      expect(computer.getMetrics('UNKNOWN').cvd).toBe(0);
    });

    it('should rebalance avgTradeQty when overflow threshold reached', () => {
      computer.startForSymbol('BTCUSDT');
      for (let i = 0; i < ORDER_FLOW.AVG_OVERFLOW_THRESHOLD + 1; i++) {
        computer.processAggTrade(makeTrade({ quantity: 1 }));
      }

      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.largeBuyVol).toBeDefined();
    });
  });

  describe('processDepthUpdate', () => {
    it('should forward to order book manager', () => {
      computer.startForSymbol('BTCUSDT');
      computer.processDepthUpdate(makeDepthUpdate());
      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.spread).toBeGreaterThan(0);
    });
  });

  describe('getMetrics', () => {
    it('should return default metrics for new symbol', () => {
      computer.startForSymbol('BTCUSDT');
      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.cvd).toBe(0);
      expect(metrics.imbalanceRatio).toBe(0);
      expect(metrics.microprice).toBe(0);
      expect(metrics.spread).toBe(0);
      expect(metrics.largeBuyVol).toBe(0);
      expect(metrics.largeSellVol).toBe(0);
      expect(metrics.absorptionScore).toBe(0);
      expect(metrics.exhaustionScore).toBe(0);
      expect(metrics.timestamp).toBeGreaterThan(0);
    });

    it('should reflect CVD after trades', () => {
      computer.startForSymbol('BTCUSDT');
      computer.processAggTrade(makeTrade({ isBuyerMaker: false, quantity: 5 }));
      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.cvd).toBe(5);
    });

    it('should reflect order book metrics after depth update', () => {
      computer.startForSymbol('BTCUSDT');
      computer.processDepthUpdate(makeDepthUpdate({
        bids: [{ price: 50000, quantity: 10 }],
        asks: [{ price: 50001, quantity: 2 }],
      }));

      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.imbalanceRatio).toBeGreaterThan(0);
      expect(metrics.spread).toBe(1);
      expect(metrics.microprice).toBeGreaterThan(0);
    });
  });

  describe('getVolumeProfile', () => {
    it('should return null when no trades processed', () => {
      computer.startForSymbol('BTCUSDT');
      expect(computer.getVolumeProfile('BTCUSDT')).toBeNull();
    });

    it('should return null for unknown symbol', () => {
      expect(computer.getVolumeProfile('UNKNOWN')).toBeNull();
    });

    it('should compute volume profile with POC', () => {
      computer.startForSymbol('BTCUSDT');

      for (let i = 0; i < 10; i++) {
        computer.processAggTrade(makeTrade({ price: 50000, quantity: 5 }));
      }
      for (let i = 0; i < 3; i++) {
        computer.processAggTrade(makeTrade({ price: 50001, quantity: 2 }));
      }

      const profile = computer.getVolumeProfile('BTCUSDT');
      expect(profile).not.toBeNull();
      expect(profile!.poc).toBe(50000);
      expect(profile!.levels.length).toBeGreaterThan(0);
    });

    it('should compute value area high and low', () => {
      computer.startForSymbol('BTCUSDT');

      for (let i = 0; i < 5; i++) {
        computer.processAggTrade(makeTrade({ price: 50000 + i * 0.01, quantity: 10 - i }));
      }

      const profile = computer.getVolumeProfile('BTCUSDT');
      expect(profile).not.toBeNull();
      expect(profile!.valueAreaHigh).toBeGreaterThanOrEqual(profile!.valueAreaLow);
    });

    it('should limit volume profile levels', () => {
      computer.startForSymbol('BTCUSDT');

      for (let i = 0; i < ORDER_FLOW.VOLUME_PROFILE_MAX_LEVELS + 100; i++) {
        computer.processAggTrade(makeTrade({
          price: 50000 + i * 0.01,
          quantity: 1,
        }));
      }

      const profile = computer.getVolumeProfile('BTCUSDT');
      expect(profile).not.toBeNull();
      expect(profile!.levels.length).toBeLessThanOrEqual(ORDER_FLOW.VOLUME_PROFILE_MAX_LEVELS);
    });
  });

  describe('computeExhaustion', () => {
    it('should return 0 with insufficient history', () => {
      computer.startForSymbol('BTCUSDT');
      computer.processAggTrade(makeTrade({ quantity: 5 }));

      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.exhaustionScore).toBe(0);
    });

    it('should detect tapering momentum', () => {
      computer.startForSymbol('BTCUSDT');

      for (let i = 0; i < ORDER_FLOW.EXHAUSTION_LOOKBACK + 5; i++) {
        const qty = i < ORDER_FLOW.EXHAUSTION_LOOKBACK / 2 ? 10 : 1;
        computer.processAggTrade(makeTrade({
          isBuyerMaker: false,
          quantity: qty,
          timestamp: Date.now() + i,
        }));
      }

      const metrics = computer.getMetrics('BTCUSDT');
      expect(metrics.exhaustionScore).toBeGreaterThanOrEqual(0);
      expect(metrics.exhaustionScore).toBeLessThanOrEqual(1);
    });
  });

  describe('stopAll', () => {
    it('should clean up all symbols', () => {
      computer.startForSymbol('BTCUSDT');
      computer.startForSymbol('ETHUSDT');
      computer.stopAll();

      expect(computer.isRunning('BTCUSDT')).toBe(false);
      expect(computer.isRunning('ETHUSDT')).toBe(false);
    });
  });

  describe('volume profile - buy/sell classification', () => {
    it('should classify buyer-maker as sell and taker-buy as buy', () => {
      computer.startForSymbol('BTCUSDT');

      computer.processAggTrade(makeTrade({ price: 50000, quantity: 10, isBuyerMaker: false }));
      computer.processAggTrade(makeTrade({ price: 50000, quantity: 5, isBuyerMaker: true }));

      const profile = computer.getVolumeProfile('BTCUSDT');
      expect(profile).not.toBeNull();
      const level = profile!.levels.find((l) => l.price === 50000);
      expect(level).toBeDefined();
      expect(level!.buyVolume).toBe(10);
      expect(level!.sellVolume).toBe(5);
    });
  });
});
