import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@marketmind/types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@marketmind/types')>();
  return {
    ...actual,
    getRoundTripFee: vi.fn(({ marketType }: { marketType?: string }) =>
      marketType === 'SPOT' ? 0.002 : 0.0008
    ),
  };
});

vi.mock('../../constants', () => ({
  AUTO_TRADING_ORDER: {
    DEFAULT_MIN_NOTIONAL: 5,
    MIN_NOTIONAL_BUFFER: 1.1,
  },
}));

const mockDbSelect = vi.fn();
vi.mock('../../db', () => ({
  db: {
    select: (...args: unknown[]) => mockDbSelect(...args),
  },
}));

vi.mock('../../db/schema', () => ({
  klines: { symbol: 'symbol', interval: 'interval', openTime: 'openTime', marketType: 'marketType' },
  tradeExecutions: {
    setupType: 'setupType',
    symbol: 'symbol',
    status: 'status',
    pnlPercent: 'pnlPercent',
    walletId: 'walletId',
  },
}));

vi.mock('drizzle-orm', () => ({
  and: vi.fn((...args: unknown[]) => args),
  eq: vi.fn((col: unknown, val: unknown) => ({ col, val })),
  sql: vi.fn((strings: TemplateStringsArray) => strings[0]),
}));

vi.mock('../../utils/errors', () => ({
  serializeError: vi.fn((e: unknown) => String(e)),
}));

const mockFormatPrice = vi.fn((price: number, _tickSize?: string) => String(price));
const mockFormatQuantity = vi.fn((qty: number, _stepSize?: string) => String(qty));
vi.mock('../../utils/formatters', () => ({
  formatPriceForBinance: (...args: Parameters<typeof mockFormatPrice>) => mockFormatPrice(...args),
  formatQuantityForBinance: (...args: Parameters<typeof mockFormatQuantity>) => mockFormatQuantity(...args),
}));

vi.mock('../../utils/kline-mapper', () => ({
  mapDbKlinesReversed: vi.fn((klines: unknown[]) => klines),
}));

const mockValidateMinNotional = vi.fn((): { isValid: boolean; reason?: string } => ({ isValid: true }));
const mockCalculateVolatilityAdj = vi.fn(() => ({
  factor: 1.0,
  isHighVolatility: false,
  atrPercent: 2.0,
  rationale: 'Normal volatility',
}));
vi.mock('../../services/trade-validation', () => ({
  calculateVolatilityAdjustment: (...args: Parameters<typeof mockCalculateVolatilityAdj>) => mockCalculateVolatilityAdj(...args),
  validateMinNotional: (...args: Parameters<typeof mockValidateMinNotional>) => mockValidateMinNotional(...args),
  VOLATILITY_DEFAULTS: { ATR_PERIOD: 14, HIGH_VOLATILITY_THRESHOLD: 5, REDUCTION_FACTOR: 0.7 },
}));

const mockFuturesSubmitOrder = vi.fn();
const mockFuturesSetLeverage = vi.fn();
const mockFuturesSetMarginType = vi.fn();
vi.mock('../../exchange', () => ({
  getFuturesClient: vi.fn(() => ({
    submitOrder: mockFuturesSubmitOrder,
    setLeverage: mockFuturesSetLeverage,
    setMarginType: mockFuturesSetMarginType,
  })),
  getSpotClient: vi.fn(() => ({
    submitOrder: vi.fn().mockResolvedValue({
      orderId: '200',
      symbol: 'BTCUSDT',
      side: 'BUY',
      origQty: '0.001',
      executedQty: '0.001',
      price: '50000',
    }),
  })),
}));

vi.mock('../../services/binance/binance-client', () => ({
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'PAPER'),
}));

const mockGetSymbolFilters = vi.fn().mockResolvedValue(new Map());
vi.mock('../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(() => ({
    getSymbolFilters: mockGetSymbolFilters,
  })),
}));

const mockCreateSLOrder = vi.fn();
const mockCreateTPOrder = vi.fn();
vi.mock('../../services/protection/protection-orders', () => ({
  createStopLossOrder: (...args: unknown[]) => mockCreateSLOrder(...args),
  createTakeProfitOrder: (...args: unknown[]) => mockCreateTPOrder(...args),
}));

vi.mock('../../logging/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    trace: vi.fn(),
    debug: vi.fn(),
  },
}));

import { AutoTradingService } from '../../services/auto-trading/auto-trading';

const createMockWallet = (overrides: Record<string, unknown> = {}) => ({
  id: 'wallet-1',
  userId: 'user-1',
  name: 'Test Wallet',
  walletType: 'LIVE',
  apiKey: 'encrypted-key',
  apiSecret: 'encrypted-secret',
  currentBalance: '10000',
  ...overrides,
});

describe('AutoTradingService', () => {
  let service: AutoTradingService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AutoTradingService();
    mockGetSymbolFilters.mockResolvedValue(new Map());
  });

  describe('executeBinanceOrder', () => {
    it('should throw for paper wallets', async () => {
      const wallet = createMockWallet({ walletType: 'PAPER' });
      const orderParams = {
        symbol: 'BTCUSDT',
        side: 'BUY' as const,
        type: 'LIMIT' as const,
        quantity: 0.01,
        price: 50000,
        timeInForce: 'GTC' as const,
      };

      await expect(service.executeBinanceOrder(wallet as any, orderParams, 'FUTURES'))
        .rejects.toThrow('Paper wallets cannot execute real orders');
    });

    it('should execute futures order with correct params', async () => {
      const wallet = createMockWallet();
      mockFuturesSubmitOrder.mockResolvedValue({
        orderId: '100',
        symbol: 'BTCUSDT',
        side: 'BUY',
        origQty: '0.01',
        executedQty: '0.01',
        price: '50000',
      });

      const orderParams = {
        symbol: 'BTCUSDT',
        side: 'BUY' as const,
        type: 'LIMIT' as const,
        quantity: 0.01,
        price: 50000,
        timeInForce: 'GTC' as const,
      };

      const result = await service.executeBinanceOrder(wallet as any, orderParams, 'FUTURES');
      expect(result.orderId).toBe('100');
      expect(mockFuturesSubmitOrder).toHaveBeenCalled();
    });

    it('should throw when notional is below minimum', async () => {
      const wallet = createMockWallet();
      const filters = new Map([['BTCUSDT', { minNotional: 10, stepSize: 0.001, tickSize: 0.01 }]]);
      mockGetSymbolFilters.mockResolvedValue(filters);

      const orderParams = {
        symbol: 'BTCUSDT',
        side: 'BUY' as const,
        type: 'LIMIT' as const,
        quantity: 0.0001,
        price: 50,
        timeInForce: 'GTC' as const,
      };

      await expect(service.executeBinanceOrder(wallet as any, orderParams, 'FUTURES'))
        .rejects.toThrow('notional');
    });

    it('should include stopPrice for stop orders', async () => {
      const wallet = createMockWallet();
      mockFuturesSubmitOrder.mockResolvedValue({
        orderId: '101',
        symbol: 'BTCUSDT',
        side: 'SELL',
        origQty: '0.01',
        executedQty: '0.01',
        price: '49000',
      });

      const orderParams = {
        symbol: 'BTCUSDT',
        side: 'SELL' as const,
        type: 'STOP_MARKET' as const,
        quantity: 0.01,
        stopPrice: 49000,
        reduceOnly: true,
      };

      await service.executeBinanceOrder(wallet as any, orderParams, 'FUTURES');
      expect(mockFuturesSubmitOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          stopPrice: expect.any(String),
          reduceOnly: true,
        })
      );
    });

    it('should execute spot order when marketType is SPOT', async () => {
      const wallet = createMockWallet();
      const orderParams = {
        symbol: 'BTCUSDT',
        side: 'BUY' as const,
        type: 'LIMIT' as const,
        quantity: 0.01,
        price: 50000,
        timeInForce: 'GTC' as const,
      };

      const result = await service.executeBinanceOrder(wallet as any, orderParams, 'SPOT');
      expect(result.orderId).toBe('200');
    });

    it('should not include price for MARKET orders', async () => {
      const wallet = createMockWallet();
      mockFuturesSubmitOrder.mockResolvedValue({
        orderId: '102',
        symbol: 'BTCUSDT',
        side: 'BUY',
        origQty: '0.01',
        executedQty: '0.01',
        price: '50000',
      });

      const orderParams = {
        symbol: 'BTCUSDT',
        side: 'BUY' as const,
        type: 'MARKET' as const,
        quantity: 0.01,
        price: 50000,
      };

      await service.executeBinanceOrder(wallet as any, orderParams, 'FUTURES');
      const callArgs = mockFuturesSubmitOrder.mock.calls[0]![0];
      expect(callArgs.price).toBeUndefined();
    });
  });

  describe('createStopLossOrder', () => {
    it('should use protection order service for FUTURES', async () => {
      mockCreateSLOrder.mockResolvedValue({ algoId: '42' });
      const wallet = createMockWallet();

      const result = await service.createStopLossOrder({
        wallet: wallet as any,
        symbol: 'BTCUSDT',
        quantity: 0.01,
        stopLoss: 49000,
        side: 'LONG',
        marketType: 'FUTURES',
      });
      expect(result).toEqual({ algoId: '42', isAlgoOrder: true });
      expect(mockCreateSLOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          symbol: 'BTCUSDT',
          side: 'LONG',
          quantity: 0.01,
          triggerPrice: 49000,
          marketType: 'FUTURES',
        })
      );
    });

    it('should create STOP_LOSS_LIMIT order for SPOT LONG', async () => {
      mockFuturesSubmitOrder.mockResolvedValue({
        orderId: '300',
        symbol: 'BTCUSDT',
        side: 'SELL',
        origQty: '0.01',
        executedQty: '0.01',
        price: '49000',
      });

      const wallet = createMockWallet();

      const result = await service.createStopLossOrder({
        wallet: wallet as any,
        symbol: 'BTCUSDT',
        quantity: 0.01,
        stopLoss: 49000,
        side: 'LONG',
        marketType: 'SPOT',
      });
      expect(result.isAlgoOrder).toBe(false);
    });

    it('should set price below stop for SELL side (LONG close)', async () => {
      const wallet = createMockWallet();
      const executeSpy = vi.spyOn(service, 'executeBinanceOrder').mockResolvedValue({
        orderId: '301',
        executedQty: '0.01',
        price: '49000',
        order: { orderId: '301', symbol: 'BTCUSDT', side: 'SELL', type: 'LIMIT', status: 'NEW' },
      });

      await service.createStopLossOrder({
        wallet: wallet as any,
        symbol: 'BTCUSDT',
        quantity: 0.01,
        stopLoss: 49000,
        side: 'LONG',
        marketType: 'SPOT',
      });

      const orderParams = executeSpy.mock.calls[0]![1];
      expect(orderParams.price).toBeLessThan(49000);
      executeSpy.mockRestore();
    });

    it('should set price above stop for BUY side (SHORT close)', async () => {
      const wallet = createMockWallet();
      const executeSpy = vi.spyOn(service, 'executeBinanceOrder').mockResolvedValue({
        orderId: '302',
        executedQty: '0.01',
        price: '51000',
        order: { orderId: '302', symbol: 'BTCUSDT', side: 'SELL', type: 'LIMIT', status: 'NEW' },
      });

      await service.createStopLossOrder({
        wallet: wallet as any,
        symbol: 'BTCUSDT',
        quantity: 0.01,
        stopLoss: 51000,
        side: 'SHORT',
        marketType: 'SPOT',
      });

      const orderParams = executeSpy.mock.calls[0]![1];
      expect(orderParams.price).toBeGreaterThan(51000);
      executeSpy.mockRestore();
    });
  });

  describe('createTakeProfitOrder', () => {
    it('should use protection order service for FUTURES', async () => {
      mockCreateTPOrder.mockResolvedValue({ algoId: '55' });
      const wallet = createMockWallet();

      const result = await service.createTakeProfitOrder({
        wallet: wallet as any,
        symbol: 'BTCUSDT',
        quantity: 0.01,
        takeProfit: 55000,
        side: 'LONG',
        marketType: 'FUTURES',
      });
      expect(result).toEqual({ algoId: '55', isAlgoOrder: true });
    });

    it('should create LIMIT order for SPOT', async () => {
      const wallet = createMockWallet();
      const executeSpy = vi.spyOn(service, 'executeBinanceOrder').mockResolvedValue({
        orderId: '400',
        executedQty: '0.01',
        price: '55000',
        order: { orderId: '400', symbol: 'BTCUSDT', side: 'SELL', type: 'LIMIT', status: 'NEW' },
      });

      const result = await service.createTakeProfitOrder({
        wallet: wallet as any,
        symbol: 'BTCUSDT',
        quantity: 0.01,
        takeProfit: 55000,
        side: 'LONG',
        marketType: 'SPOT',
      });
      expect(result.isAlgoOrder).toBe(false);
      expect(result).toHaveProperty('orderId', '400');

      const orderParams = executeSpy.mock.calls[0]![1];
      expect(orderParams.type).toBe('LIMIT');
      expect(orderParams.price).toBe(55000);
      executeSpy.mockRestore();
    });
  });

  describe('closePosition', () => {
    it('should simulate close for paper wallet', async () => {
      const wallet = createMockWallet({ walletType: 'PAPER' });

      const result = await service.closePosition(wallet as any, 'BTCUSDT', 0.01, 'SELL', 'FUTURES');
      expect(result).toEqual({ orderId: '0', avgPrice: 0 });
    });

    it('should close futures position with reduceOnly', async () => {
      const wallet = createMockWallet();
      mockFuturesSubmitOrder.mockResolvedValue({
        orderId: '500',
        avgPrice: '50500',
        price: '50500',
      });

      const result = await service.closePosition(wallet as any, 'BTCUSDT', 0.01, 'SELL', 'FUTURES');
      expect(result).toBeDefined();
      expect(result!.orderId).toBe('500');
      expect(mockFuturesSubmitOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'MARKET',
          reduceOnly: true,
        })
      );
    });

    it('should close spot position with MARKET order', async () => {
      const wallet = createMockWallet();

      const result = await service.closePosition(wallet as any, 'BTCUSDT', 0.01, 'SELL', 'SPOT');
      expect(result).toBeDefined();
      expect(result!.orderId).toBe('200');
    });

    it('should return null on error', async () => {
      const wallet = createMockWallet();
      mockFuturesSubmitOrder.mockRejectedValue(new Error('Connection error'));

      const result = await service.closePosition(wallet as any, 'BTCUSDT', 0.01, 'SELL', 'FUTURES');
      expect(result).toBeNull();
    });
  });

  describe('setFuturesLeverage', () => {
    it('should simulate for paper wallet', async () => {
      const wallet = createMockWallet({ walletType: 'PAPER' });
      await expect(service.setFuturesLeverage(wallet as any, 'BTCUSDT', 10)).resolves.not.toThrow();
      expect(mockFuturesSetLeverage).not.toHaveBeenCalled();
    });

    it('should set leverage on live wallet', async () => {
      const wallet = createMockWallet();
      mockFuturesSetLeverage.mockResolvedValue(undefined);

      await service.setFuturesLeverage(wallet as any, 'BTCUSDT', 10);
      expect(mockFuturesSetLeverage).toHaveBeenCalledWith('BTCUSDT', 10);
    });

    it('should handle "No need to change" error gracefully', async () => {
      const wallet = createMockWallet();
      mockFuturesSetLeverage.mockRejectedValue(new Error('No need to change leverage'));

      await expect(service.setFuturesLeverage(wallet as any, 'BTCUSDT', 10)).resolves.not.toThrow();
    });

    it('should throw for other errors', async () => {
      const wallet = createMockWallet();
      mockFuturesSetLeverage.mockRejectedValue(new Error('Unauthorized'));

      await expect(service.setFuturesLeverage(wallet as any, 'BTCUSDT', 10))
        .rejects.toThrow('Failed to set leverage');
    });
  });

  describe('setFuturesMarginType', () => {
    it('should simulate for paper wallet', async () => {
      const wallet = createMockWallet({ walletType: 'PAPER' });
      await expect(service.setFuturesMarginType(wallet as any, 'BTCUSDT', 'ISOLATED')).resolves.not.toThrow();
      expect(mockFuturesSetMarginType).not.toHaveBeenCalled();
    });

    it('should set margin type on live wallet', async () => {
      const wallet = createMockWallet();
      mockFuturesSetMarginType.mockResolvedValue(undefined);

      await service.setFuturesMarginType(wallet as any, 'BTCUSDT', 'ISOLATED');
      expect(mockFuturesSetMarginType).toHaveBeenCalledWith('BTCUSDT', 'ISOLATED');
    });

    it('should handle "No need to change margin type" gracefully', async () => {
      const wallet = createMockWallet();
      mockFuturesSetMarginType.mockRejectedValue(new Error('No need to change margin type'));

      await expect(service.setFuturesMarginType(wallet as any, 'BTCUSDT', 'ISOLATED')).resolves.not.toThrow();
    });

    it('should throw for other margin type errors', async () => {
      const wallet = createMockWallet();
      mockFuturesSetMarginType.mockRejectedValue(new Error('Server error'));

      await expect(service.setFuturesMarginType(wallet as any, 'BTCUSDT', 'CROSSED'))
        .rejects.toThrow('Failed to set margin type');
    });
  });
});
