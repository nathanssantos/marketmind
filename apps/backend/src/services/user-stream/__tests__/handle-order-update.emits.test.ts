import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockDbUpdate = vi.fn();
const mockDbSelect = vi.fn().mockReturnValue({
  from: vi.fn().mockReturnValue({
    where: vi.fn().mockReturnValue({
      limit: vi.fn().mockResolvedValue([]),
    }),
  }),
});

vi.mock('../../../db', () => ({
  db: {
    update: (...args: unknown[]) => mockDbUpdate(...args),
    select: (...args: unknown[]) => mockDbSelect(...args),
  },
}));

vi.mock('../../../db/schema', () => ({
  orders: {},
  tradeExecutions: {},
}));

vi.mock('../../executions/execution-manager', () => ({
  detectExitReason: vi.fn(() => null),
  isClosingSide: vi.fn(() => false),
}));

vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn() },
  serializeError: vi.fn((e: unknown) => String(e)),
}));

const mockEmitOrderCancelled = vi.fn();
const mockEmitOrderUpdate = vi.fn();
const mockEmitPositionUpdate = vi.fn();
vi.mock('../../websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitOrderCancelled: mockEmitOrderCancelled,
    emitOrderUpdate: mockEmitOrderUpdate,
    emitPositionUpdate: mockEmitPositionUpdate,
  })),
}));

vi.mock('../handle-pending-fill', () => ({ handlePendingFill: vi.fn() }));
const mockHandleEntryPart = vi.fn();
vi.mock('../handle-entry-part', () => ({
  handleEntryPart: (...args: unknown[]) => mockHandleEntryPart(...args),
  waitForPartsUnderWay: async () => undefined,
}));
vi.mock('../handle-untracked-fill', () => ({ handleUntrackedReduceFill: vi.fn(), handleManualOrderFill: vi.fn() }));
vi.mock('../handle-exit-fill', () => ({ handleExitFill: vi.fn() }));

import { handleOrderUpdate } from '../handle-order-update';
import type { UserStreamContext, FuturesOrderUpdate } from '../types';

const createMockCtx = (): UserStreamContext => ({
  connections: new Map(),
  getCachedWallet: vi.fn(),
  invalidateWalletCache: vi.fn(),
  withPyramidLock: vi.fn(async (_walletId: string, _symbol: string, fn: () => Promise<unknown>) => fn()),
  mergeIntoExistingPosition: vi.fn(),
  syncPositionFromExchange: vi.fn(),
  scheduleDebouncedSlTpUpdate: vi.fn(),
  cancelPendingEntryOrders: vi.fn(),
  closeResidualPosition: vi.fn(),
  verifyAlgoFillProcessed: vi.fn(),
  recentAlgoEntrySymbols: new Map(),
} as never);

const makeEvent = (overrides: Partial<FuturesOrderUpdate['o']> = {}): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: Date.now(),
  T: Date.now(),
  o: {
    s: 'BTCUSDT',
    c: 'client-id',
    S: 'BUY',
    o: 'LIMIT',
    f: 'GTC',
    q: '0.1',
    p: '50000',
    X: 'CANCELED',
    x: 'CANCELED',
    i: 99,
    L: '0',
    z: '0',
    ap: '0',
    rp: '0',
    n: '0',
    N: 'USDT',
    ps: 'BOTH',
    ...overrides,
  } as never,
} as never);

const letThePendingEntryBe = (rows: unknown[]): void => {
  mockDbSelect.mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(rows),
      }),
    }),
  });
};

describe('handleOrderUpdate — CANCELED branch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('emits order:cancelled + per-execution order:update + position:update when pending execution was cancelled', async () => {
    const cancelledRow = { id: 'exec-99', walletId: 'wallet-1', entryOrderId: '99', status: 'cancelled' };
    letThePendingEntryBe([{ ...cancelledRow, status: 'pending' }]);
    mockDbUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([cancelledRow]),
        }),
      }),
    });

    const event = makeEvent({ X: 'CANCELED', x: 'CANCELED', i: 99 });

    await handleOrderUpdate(createMockCtx(), 'wallet-1', event);

    expect(mockEmitOrderCancelled).toHaveBeenCalledWith('wallet-1', '99');
    expect(mockEmitOrderUpdate).toHaveBeenCalledWith('wallet-1', { id: 'exec-99', status: 'cancelled' });
    expect(mockEmitPositionUpdate).toHaveBeenCalledWith('wallet-1', cancelledRow);
  });

  it('still emits order:cancelled even when no pending execution matched', async () => {
    letThePendingEntryBe([]);
    mockDbUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([]),
        }),
      }),
    });

    const event = makeEvent({ X: 'CANCELED', x: 'CANCELED', i: 42 });

    await handleOrderUpdate(createMockCtx(), 'wallet-1', event);

    expect(mockEmitOrderCancelled).toHaveBeenCalledWith('wallet-1', '42');
    expect(mockEmitOrderUpdate).not.toHaveBeenCalled();
    expect(mockEmitPositionUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['EXPIRED', 'EXPIRED'],
    ['REJECTED', 'REJECTED'],
  ])('cascades %s order to pending exec → cancelled, emits expected events', async (status, execType) => {
    const cancelledRow = { id: 'exec-77', walletId: 'wallet-1', entryOrderId: '77', status: 'cancelled' };
    letThePendingEntryBe([{ ...cancelledRow, status: 'pending' }]);
    mockDbUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([cancelledRow]),
        }),
      }),
    });

    const event = makeEvent({ X: status as never, x: execType as never, i: 77 });
    await handleOrderUpdate(createMockCtx(), 'wallet-1', event);

    expect(mockEmitOrderCancelled).toHaveBeenCalledWith('wallet-1', '77');
    expect(mockEmitOrderUpdate).toHaveBeenCalledWith('wallet-1', { id: 'exec-77', status: 'cancelled' });
    expect(mockEmitPositionUpdate).toHaveBeenCalledWith('wallet-1', cancelledRow);
  });
});

describe('handleOrderUpdate — PARTIALLY_FILLED branch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hands the executed part of a pending entry over with the quantities of the report', async () => {
    const pending = { id: 'exec-99', walletId: 'wallet-1', symbol: 'BTCUSDT', entryOrderId: '99', status: 'pending', quantity: '1.0' };
    mockDbSelect.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([pending]),
        }),
      }),
    });

    await handleOrderUpdate(createMockCtx(), 'wallet-1', makeEvent({
      X: 'PARTIALLY_FILLED',
      x: 'TRADE',
      i: 99,
      q: '1.0',
      z: '0.4',
      ap: '50010',
      L: '50020',
    }));

    expect(mockHandleEntryPart).toHaveBeenCalledTimes(1);
    expect(mockHandleEntryPart).toHaveBeenCalledWith(expect.objectContaining({
      walletId: 'wallet-1',
      pendingExecutionId: 'exec-99',
      orderId: '99',
      orderQuantity: 1,
      executedQuantity: 0.4,
      averagePrice: 50010,
      lastFilledPrice: 50020,
    }));
  });

  it('does nothing when there is no pending execution for the order', async () => {
    mockDbSelect.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
    });

    const event = makeEvent({
      X: 'PARTIALLY_FILLED',
      x: 'TRADE',
      i: 99,
      q: '1.0',
      z: '0.4',
    });

    await handleOrderUpdate(createMockCtx(), 'wallet-1', event);

    expect(mockHandleEntryPart).not.toHaveBeenCalled();
    expect(mockEmitPositionUpdate).not.toHaveBeenCalled();
  });
});

describe('handleOrderUpdate — entry fill correction for tracked exec', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const trackedExec = (overrides: Record<string, unknown> = {}) => ({
    id: 'exec-tracked',
    walletId: 'wallet-1',
    symbol: 'BTCUSDT',
    side: 'SHORT',
    status: 'open',
    entryOrderId: '1006569617293',
    entryPrice: '79623.00',
    entryFee: null,
    quantity: '1.063',
    marketType: 'FUTURES',
    ...overrides,
  });

  it('overwrites stale entry_price when WS avgPrice differs by > 0.01%', async () => {
    let selectCall = 0;
    mockDbSelect.mockImplementation(() => {
      const isPendingLookup = selectCall === 0;
      selectCall++;
      const data = isPendingLookup ? [] : [trackedExec()];
      const limitFn = vi.fn().mockResolvedValue(data);
      const whereFn = vi.fn().mockImplementation(() => ({
        limit: limitFn,
        orderBy: vi.fn().mockResolvedValue(data),
        then: (resolve: (value: unknown[]) => unknown) => resolve(data),
      }));
      return { from: vi.fn().mockReturnValue({ where: whereFn }) };
    });
    const setMock = vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([trackedExec()]) }),
    });
    mockDbUpdate.mockReturnValue({ set: setMock });

    const event = makeEvent({
      X: 'FILLED',
      x: 'TRADE',
      i: 1006569617293,
      S: 'SELL',
      ap: '79408.55',
      L: '79408',
      z: '1.063',
      rp: '0',
      n: '34.21',
    });

    await handleOrderUpdate(createMockCtx(), 'wallet-1', event);

    expect(setMock).toHaveBeenCalledWith(expect.objectContaining({ entryPrice: '79408.55' }));
    expect(setMock).toHaveBeenCalledWith(expect.objectContaining({ entryFee: '34.21', commissionAsset: 'USDT' }));
  });

  it('routes a TP fill to handleExitFill when both SL and TP order ids are set on the exec (regression: ?? bug stopped the OR chain at first non-match)', async () => {
    const { handleExitFill } = await import('../handle-exit-fill');
    const exec = {
      id: 'exec-with-both-sltp',
      walletId: 'wallet-1',
      symbol: 'BTCUSDT',
      side: 'LONG',
      status: 'open',
      entryOrderId: '50',
      entryPrice: '80320',
      quantity: '0.1',
      marketType: 'FUTURES',
      stopLossOrderId: '100',
      stopLossAlgoId: null,
      takeProfitOrderId: '200',
      takeProfitAlgoId: null,
      stopLossIsAlgo: false,
      takeProfitIsAlgo: false,
      exitReason: null,
      leverage: 1,
    };

    let selectCall = 0;
    mockDbSelect.mockImplementation(() => {
      const isPendingLookup = selectCall === 0;
      selectCall++;
      const data = isPendingLookup ? [] : [exec];
      const limitFn = vi.fn().mockResolvedValue(data);
      const whereFn = vi.fn().mockImplementation(() => ({
        limit: limitFn,
        orderBy: vi.fn().mockResolvedValue(data),
        then: (resolve: (value: unknown[]) => unknown) => resolve(data),
      }));
      return { from: vi.fn().mockReturnValue({ where: whereFn }) };
    });
    mockDbUpdate.mockReturnValue({ set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }) });

    const event = makeEvent({
      X: 'FILLED',
      x: 'TRADE',
      i: 200,
      S: 'SELL',
      ap: '80800',
      L: '80800',
      z: '0.1',
      rp: '48',
      n: '0.4',
    });

    await handleOrderUpdate(createMockCtx(), 'wallet-1', event);

    expect(handleExitFill).toHaveBeenCalledTimes(1);
    const callArgs = (handleExitFill as ReturnType<typeof vi.fn>).mock.calls[0]!;
    const passedExecution = callArgs[2];
    const isSLOrder = callArgs[9];
    const isTPOrder = callArgs[10];
    expect(passedExecution.id).toBe('exec-with-both-sltp');
    expect(isSLOrder).toBe(false);
    expect(isTPOrder).toBe(true);
  });

  it('skips update when WS avgPrice matches DB within tolerance', async () => {
    let selectCall = 0;
    mockDbSelect.mockImplementation(() => {
      const isPendingLookup = selectCall === 0;
      selectCall++;
      const data = isPendingLookup ? [] : [trackedExec({ entryPrice: '79408.55' })];
      const limitFn = vi.fn().mockResolvedValue(data);
      const whereFn = vi.fn().mockImplementation(() => ({
        limit: limitFn,
        orderBy: vi.fn().mockResolvedValue(data),
        then: (resolve: (value: unknown[]) => unknown) => resolve(data),
      }));
      return { from: vi.fn().mockReturnValue({ where: whereFn }) };
    });
    const setMock = vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([trackedExec()]) }),
    });
    mockDbUpdate.mockReturnValue({ set: setMock });

    const event = makeEvent({
      X: 'FILLED',
      x: 'TRADE',
      i: 1006569617293,
      S: 'SELL',
      ap: '79408.55',
      L: '79408',
      z: '1.063',
      rp: '0',
      n: '34.21',
    });

    await handleOrderUpdate(createMockCtx(), 'wallet-1', event);

    expect(setMock).not.toHaveBeenCalled();
  });
});
