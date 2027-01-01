import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Kline, PositionSide, TradingSetup } from '@marketmind/types';

const { mockCompute } = vi.hoisted(() => ({
  mockCompute: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../../services/pine/PineIndicatorService', () => ({
  PineIndicatorService: class {
    compute = mockCompute;
    computeMulti = vi.fn().mockResolvedValue({});
  },
}));

vi.mock('../../../utils/id', () => ({
  generateShortId: vi.fn(() => 'test-trade-id'),
}));

import { TradeExecutor, type TradeExecutorConfig } from '../TradeExecutor';

const createMockKline = (options: {
  openTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
}): Kline => ({
  openTime: options.openTime,
  closeTime: options.openTime + 3600000,
  open: options.open,
  high: options.high,
  low: options.low,
  close: options.close,
  volume: '1000',
  quoteVolume: '50000000',
  trades: 1000,
  takerBuyBaseVolume: '500',
  takerBuyQuoteVolume: '25000000',
});

const createMockSetup = (direction: PositionSide, options?: {
  stopLoss?: number;
  takeProfit?: number;
  confidence?: number;
}): TradingSetup => ({
  id: 'setup-1',
  type: 'test-setup',
  direction,
  confidence: options?.confidence ?? 80,
  entryPrice: 50000,
  stopLoss: options?.stopLoss,
  takeProfit: options?.takeProfit,
  openTime: Date.now(),
} as unknown as TradingSetup);

const executorOf = (config: Partial<TradeExecutorConfig>): TradeExecutor =>
  new TradeExecutor({ positionSizePercent: 10, commission: 0.0005, ...config });

describe('TradeExecutor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCompute.mockResolvedValue([]);
  });

  describe('constructor', () => {
    it('should create with default config', () => {
      const executor = executorOf({});
      expect(executor).toBeDefined();
    });

    it('should create with custom config', () => {
      const config: TradeExecutorConfig = {
        positionSizePercent: 20,
        commission: 0.001,
      };
      const executor = new TradeExecutor(config);
      expect(executor).toBeDefined();
    });
  });

  describe('resolveEntryPrice', () => {
    it('should return close price of entry kline', () => {
      const executor = executorOf({});
      const entryKline = createMockKline({
        openTime: Date.now(),
        open: '50000',
        high: '51000',
        low: '49500',
        close: '50500',
      });

      expect(executor.resolveEntryPrice(entryKline)).toBe(50500);
    });
  });

  describe('resolveStopLossAndTakeProfit', () => {
    it('should use setup values when provided', () => {
      const executor = executorOf({});
      const setup = createMockSetup('LONG', { stopLoss: 49000, takeProfit: 52000 });

      const result = executor.resolveStopLossAndTakeProfit(setup, 50000, 1);

      expect(result.stopLoss).toBe(49000);
      expect(result.takeProfit).toBe(52000);
    });

    it('should use config percentages for LONG when setup values not provided', () => {
      const executor = executorOf({ stopLossPercent: 2, takeProfitPercent: 4 });
      const setup = createMockSetup('LONG');

      const result = executor.resolveStopLossAndTakeProfit(setup, 50000, 1);

      expect(result.stopLoss).toBe(49000);
      expect(result.takeProfit).toBe(52000);
    });

    it('should use config percentages for SHORT when setup values not provided', () => {
      const executor = executorOf({ stopLossPercent: 2, takeProfitPercent: 4 });
      const setup = createMockSetup('SHORT');

      const result = executor.resolveStopLossAndTakeProfit(setup, 50000, 1);

      expect(result.stopLoss).toBe(51000);
      expect(result.takeProfit).toBe(48000);
    });

    it('puts the chosen percentages before the levels of the strategy when the strategy levels are off', () => {
      const executor = executorOf({ useAlgorithmicLevels: false, stopLossPercent: 1 });
      const setup = createMockSetup('LONG', { stopLoss: 49000, takeProfit: 52000 });

      expect(executor.resolveStopLossAndTakeProfit(setup, 50000, 1)).toEqual({ stopLoss: 49500, takeProfit: 52000 });
    });

    it('should return undefined when no values available', () => {
      const executor = executorOf({});
      const setup = createMockSetup('LONG');

      const result = executor.resolveStopLossAndTakeProfit(setup, 50000, 1);

      expect(result.stopLoss).toBeUndefined();
      expect(result.takeProfit).toBeUndefined();
    });
  });

  describe('calculatePositionSize', () => {
    it.each([
      [10, { positionSize: 0.02, positionValue: 1000 }],
      [25, { positionSize: 0.05, positionValue: 2500 }],
    ])('puts %d%% of the equity in the trade', (positionSizePercent, expected) => {
      expect(executorOf({ positionSizePercent }).calculatePositionSize(10000, 50000)).toEqual(expected);
    });
  });

  describe('applyVolatilityAdjustment', () => {
    it('should not adjust when insufficient klines', async () => {
      const executor = executorOf({});
      const klines: Kline[] = [];

      const result = await executor.applyVolatilityAdjustment(0.1, 50000, klines, 5, 0);

      expect(result.positionSize).toBe(0.1);
      expect(result.positionValue).toBe(5000);
    });

    it('should not adjust when no ATR available', async () => {
      mockCompute.mockResolvedValue([]);
      const executor = executorOf({});
      const klines = Array(20).fill(null).map((_, i) =>
        createMockKline({ openTime: Date.now() + i * 3600000, open: '50000', high: '51000', low: '49000', close: '50000' })
      );

      const result = await executor.applyVolatilityAdjustment(0.1, 50000, klines, 15, 0);

      expect(result.positionSize).toBe(0.1);
    });

    it('should reduce position size in high volatility', async () => {
      mockCompute.mockResolvedValue([2000]);
      const executor = executorOf({});
      const klines = Array(20).fill(null).map((_, i) =>
        createMockKline({ openTime: Date.now() + i * 3600000, open: '50000', high: '52000', low: '48000', close: '50000' })
      );

      const result = await executor.applyVolatilityAdjustment(0.1, 50000, klines, 15, 0);

      expect(result.positionSize).toBeCloseTo(0.07, 5);
    });

    it('should not reduce in normal volatility', async () => {
      mockCompute.mockResolvedValue([500]);
      const executor = executorOf({});
      const klines = Array(20).fill(null).map((_, i) =>
        createMockKline({ openTime: Date.now() + i * 3600000, open: '50000', high: '50500', low: '49500', close: '50000' })
      );

      const result = await executor.applyVolatilityAdjustment(0.1, 50000, klines, 15, 0);

      expect(result.positionSize).toBe(0.1);
    });
  });

  describe('checkMinNotional', () => {
    it('should return true for sufficient position value', () => {
      const executor = executorOf({});

      const result = executor.checkMinNotional(100);

      expect(result).toBe(true);
    });

    it('should return false for insufficient position value', () => {
      const executor = executorOf({});

      const result = executor.checkMinNotional(0.5);

      expect(result).toBe(false);
    });
  });

  describe('checkMinProfit', () => {
    it('should return true when no minProfitPercent configured', () => {
      const executor = executorOf({});

      const result = executor.checkMinProfit(50000, 52000, 'LONG', undefined, 0.001);

      expect(result).toBe(true);
    });

    it('should return true when no takeProfit', () => {
      const executor = executorOf({ minProfitPercent: 1 });

      const result = executor.checkMinProfit(50000, undefined, 'LONG', 1, 0.001);

      expect(result).toBe(true);
    });

    it('should return true for LONG with sufficient profit', () => {
      const executor = executorOf({});

      const result = executor.checkMinProfit(50000, 53000, 'LONG', 1, 0.001);

      expect(result).toBe(true);
    });

    it('should return true for SHORT with sufficient profit', () => {
      const executor = executorOf({});

      const result = executor.checkMinProfit(50000, 47000, 'SHORT', 1, 0.001);

      expect(result).toBe(true);
    });

    it('should return false when profit below minimum', () => {
      const executor = executorOf({});

      const result = executor.checkMinProfit(50000, 50100, 'LONG', 5, 0.001);

      expect(result).toBe(false);
    });
  });

  describe('checkRiskReward', () => {
    it.each([
      ['LONG', 48900, 52000],
      ['SHORT', 51100, 48000],
      ['LONG', 48900, undefined],
    ] as const)('refuses a %s entered at %s beyond its stop, target %s', (direction, entryPrice, takeProfit) => {
      const executor = executorOf({ minRiskRewardRatio: 1 });

      expect(executor.checkRiskReward(entryPrice, direction === 'LONG' ? 49000 : 51000, takeProfit, direction, 0)).toBe(false);
    });

    it('should return true when no stopLoss', () => {
      const executor = executorOf({ minRiskRewardRatio: 2 });

      const result = executor.checkRiskReward(50000, undefined, 52000, 'LONG', 0);

      expect(result).toBe(true);
    });

    it('should return true when no takeProfit', () => {
      const executor = executorOf({ minRiskRewardRatio: 2 });

      const result = executor.checkRiskReward(50000, 49000, undefined, 'LONG', 0);

      expect(result).toBe(true);
    });

    it('should return true for LONG with good R:R', () => {
      const executor = executorOf({ minRiskRewardRatio: 2 });

      const result = executor.checkRiskReward(50000, 49000, 52000, 'LONG', 0);

      expect(result).toBe(true);
    });

    it('should return false for LONG with poor R:R', () => {
      const executor = executorOf({ minRiskRewardRatio: 2 });

      const result = executor.checkRiskReward(50000, 49000, 50500, 'LONG', 0);

      expect(result).toBe(false);
    });

    it('should return true for SHORT with good R:R', () => {
      const executor = executorOf({ minRiskRewardRatio: 2 });

      const result = executor.checkRiskReward(50000, 51000, 48000, 'SHORT', 0);

      expect(result).toBe(true);
    });

    it('should return false for SHORT with poor R:R', () => {
      const executor = executorOf({ minRiskRewardRatio: 2 });

      const result = executor.checkRiskReward(50000, 51000, 49500, 'SHORT', 0);

      expect(result).toBe(false);
    });
  });

  describe('createTrade', () => {
    it('should create LONG trade with correct PnL', () => {
      const executor = executorOf({ commission: 0.001 });
      const setup = createMockSetup('LONG');
      const entryTime = Date.now();

      const result = executor.createTrade({
        setup,
        actualEntryTime: entryTime,
        entryPrice: 50000,
        exitTime: new Date(entryTime + 3600000).toISOString(),
        exitPrice: 51000,
        positionSize: 0.1,
        stopLoss: 49000,
        takeProfit: 52000,
        exitReason: 'TAKE_PROFIT',
      });

      expect(result.id).toBe('test-trade-id');
      expect(result.setupType).toBe('test-setup');
      expect(result.side).toBe('LONG');
      expect(result.entryPrice).toBe(50000);
      expect(result.exitPrice).toBe(51000);
      expect(result.quantity).toBe(0.1);
      expect(result.pnl).toBe(100);
      expect(result.commission).toBeCloseTo(10.1, 1);
      expect(result.netPnl).toBeCloseTo(89.9, 1);
      expect(result.exitReason).toBe('TAKE_PROFIT');
      expect(result.status).toBe('CLOSED');
    });

    it('should create SHORT trade with correct PnL', () => {
      const executor = executorOf({ commission: 0.001 });
      const setup = createMockSetup('SHORT');
      const entryTime = Date.now();

      const result = executor.createTrade({
        setup,
        actualEntryTime: entryTime,
        entryPrice: 50000,
        exitTime: new Date(entryTime + 3600000).toISOString(),
        exitPrice: 49000,
        positionSize: 0.1,
        stopLoss: 51000,
        takeProfit: 48000,
        exitReason: 'STOP_LOSS',
      });

      expect(result.side).toBe('SHORT');
      expect(result.pnl).toBe(100);
      expect(result.exitReason).toBe('STOP_LOSS');
    });

    it('should calculate negative PnL for losing trade', () => {
      const executor = executorOf({ commission: 0.001 });
      const setup = createMockSetup('LONG');
      const entryTime = Date.now();

      const result = executor.createTrade({
        setup,
        actualEntryTime: entryTime,
        entryPrice: 50000,
        exitTime: new Date(entryTime + 3600000).toISOString(),
        exitPrice: 49000,
        positionSize: 0.1,
        stopLoss: 48000,
        takeProfit: 52000,
        exitReason: 'STOP_LOSS',
      });

      expect(result.pnl).toBe(-100);
      expect(result.netPnl).toBeLessThan(-100);
    });

    it('should include setup confidence', () => {
      const executor = executorOf({});
      const setup = createMockSetup('LONG', { confidence: 85 });
      const entryTime = Date.now();

      const result = executor.createTrade({
        setup,
        actualEntryTime: entryTime,
        entryPrice: 50000,
        exitTime: new Date(entryTime + 3600000).toISOString(),
        exitPrice: 51000,
        positionSize: 0.1,
        stopLoss: 49000,
        takeProfit: 52000,
        exitReason: 'TAKE_PROFIT',
      });

      expect(result.setupConfidence).toBe(85);
    });

    it('should handle EXIT_CONDITION reason', () => {
      const executor = executorOf({});
      const setup = createMockSetup('LONG');
      const entryTime = Date.now();

      const result = executor.createTrade({
        setup,
        actualEntryTime: entryTime,
        entryPrice: 50000,
        exitTime: new Date(entryTime + 3600000).toISOString(),
        exitPrice: 50500,
        positionSize: 0.1,
        stopLoss: 49000,
        takeProfit: 52000,
        exitReason: 'EXIT_CONDITION',
      });

      expect(result.exitReason).toBe('EXIT_CONDITION');
    });


    it('should handle END_OF_PERIOD reason', () => {
      const executor = executorOf({});
      const setup = createMockSetup('LONG');
      const entryTime = Date.now();

      const result = executor.createTrade({
        setup,
        actualEntryTime: entryTime,
        entryPrice: 50000,
        exitTime: new Date(entryTime + 3600000).toISOString(),
        exitPrice: 50200,
        positionSize: 0.1,
        stopLoss: 49000,
        takeProfit: 52000,
        exitReason: 'END_OF_PERIOD',
      });

      expect(result.exitReason).toBe('END_OF_PERIOD');
    });
  });
});
