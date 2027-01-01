import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockDbUpdate = vi.fn().mockReturnValue({
  set: vi.fn().mockReturnValue({
    where: vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{ id: 'exec-1' }]),
    }),
  }),
});

const mockDbInsert = vi.fn().mockReturnValue({
  values: vi.fn().mockResolvedValue(undefined),
});

vi.mock('../../../db', () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => [] }) }),
    update: (...args: unknown[]) => mockDbUpdate(...args),
    insert: (...args: unknown[]) => mockDbInsert(...args),
  },
}));

vi.mock('../../../db/schema', () => ({
  tradeExecutions: { id: 'trade_executions.id', status: 'trade_executions.status' },
  wallets: { id: 'wallets.id', currentBalance: 'wallets.currentBalance' },
}));

const mockGetAllTradeFeesForPosition = vi.fn().mockResolvedValue(null);
const mockGetOrderEntryFee = vi.fn().mockResolvedValue(null);
const mockGetPosition = vi.fn().mockResolvedValue(null);
const mockCancelFuturesAlgoOrder = vi.fn().mockResolvedValue(undefined);
const mockCancelFuturesOrder = vi.fn().mockResolvedValue(undefined);

vi.mock('../../binance/binance-futures-client', () => ({
  getAllTradeFeesForPosition: (...args: unknown[]) => mockGetAllTradeFeesForPosition(...args),
  getOrderEntryFee: (...args: unknown[]) => mockGetOrderEntryFee(...args),
  getPosition: (...args: unknown[]) => mockGetPosition(...args),
  cancelFuturesAlgoOrder: (...args: unknown[]) => mockCancelFuturesAlgoOrder(...args),
  cancelFuturesOrder: (...args: unknown[]) => mockCancelFuturesOrder(...args),
}));

vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn() },
  serializeError: vi.fn((e: unknown) => String(e)),
}));

vi.mock('../../binance/binance-event-logger', () => ({
  logHandlerAction: vi.fn(),
  logHandlerError: vi.fn(),
}));

const mockSyncWalletIncome = vi.fn().mockResolvedValue({ fetched: 0, inserted: 0, linked: 0 });
vi.mock('../../income-events/syncFromBinance', () => ({
  syncWalletIncome: (...args: unknown[]) => mockSyncWalletIncome(...args),
}));

const mockInvalidateExecutionCache = vi.fn();
vi.mock('../../binance/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: (...args: unknown[]) => mockInvalidateExecutionCache(...args) },
}));

const mockEmitPositionUpdate = vi.fn();
const mockEmitOrderUpdate = vi.fn();
const mockEmitPositionClosed = vi.fn();
const mockEmitWalletUpdate = vi.fn();

vi.mock('../../websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: mockEmitPositionUpdate,
    emitOrderUpdate: mockEmitOrderUpdate,
    emitPositionClosed: mockEmitPositionClosed,
    emitWalletUpdate: mockEmitWalletUpdate,
    emitTradeNotification: vi.fn(),
  })),
}));

vi.mock('@marketmind/utils', async () => {
  const actual = await vi.importActual<typeof import('@marketmind/utils')>('@marketmind/utils');
  return {
    ...actual,
    calculatePnl: vi.fn(() => ({
      grossPnl: 100,
      totalFees: 2,
      netPnl: 98,
      pnlPercent: 4.9,
      marginValue: 2000,
    })),
  };
});

import { handleExitFill } from '../handle-exit-fill';
import type { UserStreamContext } from '../types';

const createMockExecution = (overrides = {}) => ({
  id: 'exec-1',
  userId: 'user-1',
  walletId: 'wallet-1',
  symbol: 'BTCUSDT',
  side: 'LONG' as const,
  entryPrice: '50000',
  quantity: '0.1',
  leverage: 10,
  status: 'open',
  marketType: 'FUTURES',
  entryFee: '0.5',
  exitFee: null,
  accumulatedFunding: '0',
  partialClosePnl: '0',
  entryOrderId: '12345',
  stopLoss: '49000',
  takeProfit: '52000',
  stopLossAlgoId: 'sl-algo-1',
  stopLossOrderId: null,
  stopLossIsAlgo: true,
  takeProfitAlgoId: 'tp-algo-1',
  takeProfitOrderId: null,
  takeProfitIsAlgo: true,
  exitReason: null,
  openedAt: new Date('2024-01-01'),
  createdAt: new Date('2024-01-01'),
  setupId: null,
  ...overrides,
});

const createMockCtx = (overrides: Partial<UserStreamContext> = {}): UserStreamContext => {
  const mockApiClient = {
    cancelOrder: vi.fn().mockResolvedValue({ status: 'CANCELED' }),
  };
  return {
    connections: new Map([['wallet-1', { wsClient: {} as never, apiClient: mockApiClient as never }]]),
    getCachedWallet: vi.fn().mockResolvedValue({ id: 'wallet-1', userId: 'user-1' }),
    invalidateWalletCache: vi.fn(),
    withPyramidLock: vi.fn(),
    mergeIntoExistingPosition: vi.fn(),
    syncPositionFromExchange: vi.fn(),
    scheduleProtectionResize: vi.fn(),
    cancelPendingEntryOrders: vi.fn().mockResolvedValue(undefined),
    closeResidualPosition: vi.fn().mockResolvedValue(undefined),
    verifyAlgoFillProcessed: vi.fn(),
    recentAlgoEntrySymbols: new Map(),
    ...overrides,
  };
};

const onlyFillOf = (quantity: string) => ({
  fromOwnProtectionOrder: false,
  lastFilledQuantity: parseFloat(quantity),
  commissionAsset: 'USDT',
  filledAt: 0,
  otherEntriesOnSide: [],
});

describe('handleExitFill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockDbUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: 'exec-1' }]),
        }),
      }),
    });
    mockDbInsert.mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    });
  });

  it('should detect partial close when exchange reports remaining quantity', async () => {
    mockGetPosition.mockResolvedValueOnce({
      positionAmt: '0.05',
      entryPrice: '50500',
    });

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.05',
      commission: '0.25',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.05'),
    });

    expect(mockDbUpdate).toHaveBeenCalled();
    expect(mockInvalidateExecutionCache).toHaveBeenCalledWith('BTCUSDT');
    expect(mockEmitPositionUpdate).toHaveBeenCalled();
  });

  it('should schedule SL/TP update on partial close when protection exists', async () => {
    mockGetPosition.mockResolvedValueOnce({
      positionAmt: '0.05',
      entryPrice: '50500',
    });

    const ctx = createMockCtx();
    const execution = createMockExecution({ stopLoss: '49000', takeProfit: '52000' });

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.05',
      commission: '0.25',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.05'),
    });

    expect(ctx.scheduleProtectionResize).toHaveBeenCalledWith('exec-1', 'wallet-1', 'BTCUSDT');
  });

  it('should perform full close when no remaining position on exchange', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    expect(mockEmitPositionClosed).toHaveBeenCalled();
  });

  it('should cancel opposite TP order when SL fills', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution({
      takeProfitAlgoId: 'tp-algo-1',
      takeProfitIsAlgo: true,
    });

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '49000',
      lastFilledPrice: '49000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    await vi.waitFor(() => expect(mockCancelFuturesAlgoOrder).toHaveBeenCalledWith(expect.anything(), 'tp-algo-1'));
  });

  it('should cancel opposite SL order when TP fills', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution({
      stopLossAlgoId: 'sl-algo-1',
      stopLossIsAlgo: true,
    });

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '52000',
      lastFilledPrice: '52000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: false,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    await vi.waitFor(() => expect(mockCancelFuturesAlgoOrder).toHaveBeenCalledWith(expect.anything(), 'sl-algo-1'));
  });

  it('cancels the protection order still stored on the row when the fill comes from an algo trigger', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution({ exitReason: 'STOP_LOSS', stopLossAlgoId: null });

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '49000',
      lastFilledPrice: '49000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: false,
      isAlgoTriggerFill: true,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    await vi.waitFor(() => expect(mockCancelFuturesAlgoOrder.mock.calls.map((call) => call[1])).toEqual(['tp-algo-1']));
  });

  it('cancels nothing on a partial close', async () => {
    mockGetPosition.mockResolvedValueOnce({ positionAmt: '0.05', entryPrice: '50500' });

    const ctx = createMockCtx();
    const execution = createMockExecution({ stopLossOrderId: '998' });

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.05',
      commission: '0.25',
      isStopOrder: false,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.05'),
    });

    expect(mockCancelFuturesAlgoOrder).not.toHaveBeenCalled();
    expect(mockCancelFuturesOrder).not.toHaveBeenCalled();
  });

  it('should classify fill as LIQUIDATION when isLiquidation flag is true', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '49000',
      lastFilledPrice: '49000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: false,
      isAlgoTriggerFill: false,
      isLiquidation: true,
      ...onlyFillOf('0.1'),
    });

    const closedCall = mockEmitPositionClosed.mock.calls[0]?.[1];
    expect(closedCall?.exitReason).toBe('LIQUIDATION');
  });

  it('should fallback to event commission when REST API fails', async () => {
    mockGetPosition.mockResolvedValueOnce(null);
    mockGetAllTradeFeesForPosition.mockRejectedValueOnce(new Error('API error'));

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    expect(mockEmitPositionClosed).toHaveBeenCalled();
  });

  it('should skip if position already closed by another process', async () => {
    mockGetPosition.mockResolvedValueOnce(null);
    mockDbUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([]),
        }),
      }),
    });

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    expect(mockEmitPositionClosed).not.toHaveBeenCalled();
  });

  it('should throw when wallet not found', async () => {
    const ctx = createMockCtx({
      getCachedWallet: vi.fn().mockResolvedValue(null),
    });
    const execution = createMockExecution();

    await expect(
      handleExitFill({
        orderType: 'MARKET',
        ctx,
        walletId: 'wallet-1',
        execution: execution as never,
        symbol: 'BTCUSDT',
        orderId: 100,
        avgPrice: '51000',
        lastFilledPrice: '51000',
        executedQty: '0.1',
        commission: '0.5',
        isStopOrder: true,
        isAlgoTriggerFill: false,
        isLiquidation: false,
        ...onlyFillOf('0.1'),
      })
    ).rejects.toThrow('Wallet not found: wallet-1');
  });

  it('should set exit reason to STOP_LOSS for SL fill', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '49000',
      lastFilledPrice: '49000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    const setCall = mockDbUpdate.mock.results[0]?.value.set;
    expect(setCall).toHaveBeenCalledWith(expect.objectContaining({ exitReason: 'STOP_LOSS' }));
  });

  it('should set exit reason to TAKE_PROFIT for TP fill', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '52000',
      lastFilledPrice: '52000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: false,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    const setCall = mockDbUpdate.mock.results[0]?.value.set;
    expect(setCall).toHaveBeenCalledWith(expect.objectContaining({ exitReason: 'TAKE_PROFIT' }));
  });

  it('should preserve exit reason from execution on algo trigger fill', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution({ exitReason: 'TRAILING_STOP' });

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '52000',
      lastFilledPrice: '52000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: false,
      isAlgoTriggerFill: true,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    const setCall = mockDbUpdate.mock.results[0]?.value.set;
    expect(setCall).toHaveBeenCalledWith(expect.objectContaining({ exitReason: 'TRAILING_STOP' }));
  });

  it('announces the profit stored on the closed trade', async () => {
    mockGetPosition.mockResolvedValueOnce(null);
    mockDbUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: 'exec-1', pnl: '148', pnlPercent: '29.6' }]),
        }),
      }),
    });

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    expect(mockEmitPositionClosed).toHaveBeenCalledWith(
      'wallet-1',
      expect.objectContaining({ pnl: 148 })
    );
  });

  it('should call cancelPendingEntryOrders after full close', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    expect(ctx.cancelPendingEntryOrders).toHaveBeenCalledWith('wallet-1', 'BTCUSDT', 'exec-1');
  });

  it('gives the cleanup no quantity to sell', async () => {
    mockGetPosition.mockResolvedValueOnce(null);

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '51000',
      lastFilledPrice: '51000',
      executedQty: '0.07',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.07'),
    });

    expect(ctx.closeResidualPosition).toHaveBeenCalledWith('wallet-1', 'BTCUSDT', 'exec-1');
  });

  it('closes the position without waiting for the cancel of its protection orders', async () => {
    mockGetPosition.mockResolvedValueOnce(null);
    const cancelThatNeverAnswers = new Promise<void>(() => undefined);
    mockCancelFuturesAlgoOrder.mockReturnValueOnce(cancelThatNeverAnswers).mockReturnValueOnce(cancelThatNeverAnswers);

    const ctx = createMockCtx();
    const execution = createMockExecution();

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '49000',
      lastFilledPrice: '49000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: true,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    expect(mockEmitPositionClosed).toHaveBeenCalled();
    await vi.waitFor(() => expect(mockCancelFuturesAlgoOrder.mock.calls.map((call) => call[1])).toEqual(['sl-algo-1', 'tp-algo-1']));
  });

  it('retries the cancel of a stored protection order after a transient error', async () => {
    vi.useRealTimers();
    mockGetPosition.mockResolvedValueOnce(null);
    mockCancelFuturesOrder.mockRejectedValueOnce(new Error('Network error'));

    const ctx = createMockCtx();
    const execution = createMockExecution({
      stopLossAlgoId: null,
      stopLossOrderId: '999',
      stopLossIsAlgo: false,
      takeProfitAlgoId: null,
      takeProfitOrderId: null,
      takeProfitIsAlgo: false,
    });

    await handleExitFill({
      orderType: 'MARKET',
      ctx,
      walletId: 'wallet-1',
      execution: execution as never,
      symbol: 'BTCUSDT',
      orderId: 100,
      avgPrice: '49000',
      lastFilledPrice: '49000',
      executedQty: '0.1',
      commission: '0.5',
      isStopOrder: false,
      isAlgoTriggerFill: false,
      isLiquidation: false,
      ...onlyFillOf('0.1'),
    });

    await vi.waitFor(
      () => expect(mockCancelFuturesOrder.mock.calls.map((call) => call[2])).toEqual(['999', '999']),
      { timeout: 1000, interval: 25 },
    );
  });

});
