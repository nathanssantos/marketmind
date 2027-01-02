import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;

const { TRADE_EXECUTIONS } = vi.hoisted(() => ({
  TRADE_EXECUTIONS: {
    id: 'trade_executions.id',
    walletId: 'walletId',
    symbol: 'symbol',
    status: 'status',
    marketType: 'marketType',
    side: 'side',
    entryFee: 'entryFee',
    commissionAsset: 'commissionAsset',
  },
}));

let storedExecution: Row = {};
let rowsReadInOrder: Array<() => unknown[]> = [];
let writtenValues: Row[] = [];

const mockDbUpdate = vi.fn((table: unknown) => ({
  set: (values: Row) => {
    writtenValues.push(values);
    if (table === TRADE_EXECUTIONS) storedExecution = { ...storedExecution, ...values };
    return { where: () => Object.assign(Promise.resolve(undefined), { returning: async () => [storedExecution] }) };
  },
}));

const mockDbSelect = vi.fn(() => ({
  from: () => ({
    where: () => ({
      limit: async () => rowsReadInOrder.shift()?.() ?? [],
      for: async () => [storedExecution],
    }),
  }),
}));

const mockDbDelete = vi.fn().mockReturnValue({
  where: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([{ id: 'pending-exec-1' }]) }),
});

vi.mock('../../../db', () => {
  const database = {
    update: (table: unknown) => mockDbUpdate(table),
    select: () => mockDbSelect(),
    delete: (...args: unknown[]) => mockDbDelete(...args),
    transaction: (work: (transaction: unknown) => Promise<unknown>) => work(database),
  };
  return { db: database };
});

vi.mock('../../../db/schema', () => ({
  tradeExecutions: TRADE_EXECUTIONS,
  orders: { walletId: 'orders.wallet_id', orderId: 'orders.order_id', status: 'orders.status', executedQty: 'orders.executed_qty', updateTime: 'orders.update_time' },
}));

const mockGetOrderEntryFee = vi.fn().mockResolvedValue(null);
const mockGetPosition = vi.fn().mockResolvedValue(null);

vi.mock('../../binance/binance-futures-client', () => ({
  getOrderEntryFee: (...args: unknown[]) => mockGetOrderEntryFee(...args),
  getPosition: (...args: unknown[]) => mockGetPosition(...args),
}));

const mockCreateStopLossOrder = vi.fn().mockResolvedValue({ orderId: null, algoId: 'sl-999', isAlgoOrder: true });
const mockCreateTakeProfitOrder = vi.fn().mockResolvedValue({ orderId: null, algoId: 'tp-999', isAlgoOrder: true });

const mockPlaceIndependentProtection = vi.fn().mockResolvedValue({ errors: [] });

vi.mock('../../../exchange', () => ({
  getFuturesClient: vi.fn(),
}));

vi.mock('../../auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(),
}));

vi.mock('../../trading/entry-protection', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../trading/entry-protection')>();
  return {
    ...original,
    placeEntryProtection: (request: Parameters<typeof original.placeEntryProtection>[0]) =>
      request.protectionMode === 'INDEPENDENT' ? mockPlaceIndependentProtection(request) : original.placeEntryProtection(request),
  };
});

vi.mock('../../protection/protection-orders', () => ({
  createStopLossOrder: (...args: unknown[]) => mockCreateStopLossOrder(...args),
  createTakeProfitOrder: (...args: unknown[]) => mockCreateTakeProfitOrder(...args),
}));

vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn() },
  serializeError: vi.fn((e: unknown) => String(e)),
}));

const mockEmitPositionUpdate = vi.fn();
const mockEmitOrderUpdate = vi.fn();
const mockEmitRiskAlert = vi.fn();
vi.mock('../../websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: mockEmitPositionUpdate,
    emitOrderUpdate: mockEmitOrderUpdate,
    emitTradeNotification: vi.fn(),
    emitRiskAlert: mockEmitRiskAlert,
  })),
}));

import { handlePendingFill, type PendingFillOutcome } from '../handle-pending-fill';
import type { UserStreamContext } from '../types';

const createMockPending = (overrides = {}) => ({
  id: 'pending-1',
  userId: 'user-1',
  walletId: 'wallet-1',
  symbol: 'BTCUSDT',
  side: 'LONG' as const,
  entryPrice: '0',
  quantity: '0.1',
  leverage: 10,
  status: 'pending',
  marketType: 'FUTURES',
  entryFee: '0',
  stopLoss: null,
  takeProfit: null,
  stopLossAlgoId: null,
  stopLossOrderId: null,
  stopLossIsAlgo: false,
  takeProfitAlgoId: null,
  takeProfitOrderId: null,
  takeProfitIsAlgo: false,
  setupId: null,
  openedAt: null,
  createdAt: new Date('2024-01-01'),
  ...overrides,
});

const createMockCtx = (overrides: Partial<UserStreamContext> = {}): UserStreamContext => ({
  connections: new Map([['wallet-1', { wsClient: {} as never, apiClient: {} as never }]]),
  getCachedWallet: vi.fn().mockResolvedValue({ id: 'wallet-1', userId: 'user-1' }),
  invalidateWalletCache: vi.fn(),
  withPyramidLock: vi.fn(async (_w, _s, fn) => fn()),
  mergeIntoExistingPosition: vi.fn().mockResolvedValue(true),
  syncPositionFromExchange: vi.fn(),
  scheduleProtectionResize: vi.fn(),
  cancelPendingEntryOrders: vi.fn().mockResolvedValue(undefined),
  closeResidualPosition: vi.fn().mockResolvedValue(undefined),
  verifyAlgoFillProcessed: vi.fn(),
  recentAlgoEntrySymbols: new Map(),
  ...overrides,
});

interface FillOptions {
  ctx?: UserStreamContext;
  existingOpen?: Row;
  entryOrder?: Row;
  quantity?: number;
  commission?: string;
}

const fillPending = async (
  pending: Row,
  { ctx = createMockCtx(), existingOpen, entryOrder, quantity = 0.1, commission = '0.25' }: FillOptions = {}
): Promise<PendingFillOutcome> => {
  storedExecution = pending;
  rowsReadInOrder = [
    () => [pending],
    () => (existingOpen ? [existingOpen] : []),
    ...(existingOpen ? [] : [() => [storedExecution]]),
    () => (entryOrder ? [entryOrder] : []),
  ];
  return handlePendingFill({
    ctx,
    walletId: 'wallet-1',
    pendingExecutionId: 'pending-1',
    symbol: 'BTCUSDT',
    orderId: '12345',
    fillPrice: 50000,
    executedQuantity: quantity,
    quantityToMerge: quantity,
    quantityToProtect: quantity,
    commission,
    commissionAsset: 'USDT',
    filledAt: 0,
  });
};

const feeAmountsWritten = (): unknown[] =>
  writtenValues.flatMap(({ entryFee }) => (entryFee ? [entryFee] : []));

describe('handlePendingFill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writtenValues = [];
  });

  it('should activate pending execution with fill price and quantity', async () => {
    const ctx = createMockCtx();
    const pending = createMockPending();

    await fillPending(pending, { ctx });

    expect(writtenValues[0]).toMatchObject({
      status: 'open',
      entryPrice: '50000',
      quantity: '0.1',
    });
  });

  it('emits position:update with the post-fill quantity (not the stale pending qty)', async () => {
    const ctx = createMockCtx();
    const pending = createMockPending({ quantity: '0.7' });

    await fillPending(pending, { ctx, quantity: 0.5 });

    expect(mockEmitPositionUpdate).toHaveBeenCalled();
    const [, payload] = mockEmitPositionUpdate.mock.calls[0]!;
    expect(payload).toMatchObject({
      id: 'pending-1',
      status: 'open',
      entryPrice: '50000',
      quantity: '0.5',
    });
  });

  it('should merge into existing position when same-side open execution exists', async () => {
    const existingOpen = { id: 'existing-1', side: 'LONG' };

    const ctx = createMockCtx();
    const pending = createMockPending({ side: 'LONG' });

    await fillPending(pending, { ctx, existingOpen });

    expect(ctx.withPyramidLock).toHaveBeenCalledWith('wallet-1', 'BTCUSDT', expect.any(Function));
    expect(ctx.mergeIntoExistingPosition).toHaveBeenCalledWith({
      walletId: 'wallet-1',
      symbol: 'BTCUSDT',
      executionId: 'existing-1',
      addedQuantity: 0.1,
      addedPrice: 50000,
      deleteExecId: 'pending-1',
      logContext: expect.any(String),
      announcedQuantity: 0.1,
    });
  });

  it('deletes the waiting entry and says the fill reduces the other side when that side is open', async () => {
    const existingOpen = { id: 'existing-1', side: 'SHORT' };

    const ctx = createMockCtx();
    const pending = createMockPending({ side: 'LONG' });

    const outcome = await fillPending(pending, { ctx, existingOpen });

    expect(outcome).toBe('REDUCES_THE_OTHER_SIDE');
    expect(mockDbDelete).toHaveBeenCalled();
    expect(mockDbUpdate).not.toHaveBeenCalled();
  });

  it('should place SL/TP orders when the pending position has them and no protection order IDs', async () => {
    const ctx = createMockCtx();
    const pending = createMockPending({
      setupId: 'setup-1',
      stopLoss: '48000',
      takeProfit: '53000',
    });

    await fillPending(pending, { ctx });

    expect(mockCreateStopLossOrder).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'BTCUSDT',
      triggerPrice: 48000,
    }));
    expect(mockCreateTakeProfitOrder).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'BTCUSDT',
      triggerPrice: 53000,
    }));
  });

  it('places SL/TP for a manual LIMIT entry that has no setupId', async () => {
    const ctx = createMockCtx();
    const pending = createMockPending({
      setupId: null,
      stopLoss: '48000',
      takeProfit: '53000',
    });

    await fillPending(pending, { ctx });

    expect(mockCreateStopLossOrder).toHaveBeenCalledWith(expect.objectContaining({ triggerPrice: 48000 }));
    expect(mockCreateTakeProfitOrder).toHaveBeenCalledWith(expect.objectContaining({ triggerPrice: 53000 }));
  });

  it('should not place SL/TP when protection order IDs already exist', async () => {
    const ctx = createMockCtx();
    const pending = createMockPending({
      setupId: 'setup-1',
      stopLoss: '48000',
      takeProfit: '53000',
      stopLossAlgoId: 'existing-sl',
      takeProfitAlgoId: 'existing-tp',
    });

    await fillPending(pending, { ctx });

    expect(mockCreateStopLossOrder).not.toHaveBeenCalled();
    expect(mockCreateTakeProfitOrder).not.toHaveBeenCalled();
  });

  it('should fetch liquidation price from exchange on activation', async () => {
    mockGetPosition.mockResolvedValueOnce({
      liquidationPrice: '42000',
    });

    const ctx = createMockCtx();
    const pending = createMockPending();

    await fillPending(pending, { ctx });

    expect(writtenValues).toContainEqual(expect.objectContaining({ liquidationPrice: '42000' }));
  });

  it('should use event commission when REST fee fetch fails', async () => {
    mockGetOrderEntryFee.mockRejectedValueOnce(new Error('API error'));

    const ctx = createMockCtx();
    const pending = createMockPending();

    await fillPending(pending, { ctx, commission: '0.5' });

    expect(feeAmountsWritten()).toContain('0.5');
  });

  it('should use REST API fee when available and greater than 0', async () => {
    mockGetOrderEntryFee.mockResolvedValueOnce({ entryFee: 1.2 });

    const ctx = createMockCtx();
    const pending = createMockPending();

    await fillPending(pending, { ctx });

    expect(feeAmountsWritten()).toContain('1.2');
  });

  it('should emit position update via WebSocket', async () => {
    const ctx = createMockCtx();
    const pending = createMockPending();

    await fillPending(pending, { ctx });

    expect(mockEmitPositionUpdate).toHaveBeenCalledWith('wallet-1', expect.objectContaining({
      status: 'open',
      entryPrice: '50000',
    }));
  });
});

describe('handlePendingFill — protection that could not be placed', () => {
  const fillPendingEntry = (pendingOverrides: Row, entryOrder?: Row): Promise<PendingFillOutcome> =>
    fillPending(createMockPending(pendingOverrides), { entryOrder });

  const protectionFailedAlert = (message: string) => ({
    type: 'ENTRY_PROTECTION_FAILED',
    level: 'critical',
    positionId: 'pending-1',
    symbol: 'BTCUSDT',
    message,
    timestamp: expect.any(Number),
  });

  beforeEach(() => {
    vi.clearAllMocks();
    writtenValues = [];
    mockCreateStopLossOrder.mockResolvedValue({ orderId: null, algoId: 'sl-999', isAlgoOrder: true });
    mockCreateTakeProfitOrder.mockResolvedValue({ orderId: null, algoId: 'tp-999', isAlgoOrder: true });
    mockPlaceIndependentProtection.mockResolvedValue({ errors: [] });
  });

  it('raises a critical risk alert when the stop loss is refused on fill', async () => {
    mockCreateStopLossOrder.mockRejectedValueOnce({ code: -2019, msg: 'Margin is insufficient.' });

    await fillPendingEntry({ stopLoss: '48000', takeProfit: '53000' });

    expect(mockEmitRiskAlert).toHaveBeenCalledTimes(1);
    expect(mockEmitRiskAlert).toHaveBeenCalledWith(
      'wallet-1',
      protectionFailedAlert('Stop loss was not placed: [-2019] Margin is insufficient.'),
    );
  });

  it('raises a critical risk alert when the take profit is refused on fill', async () => {
    mockCreateTakeProfitOrder.mockRejectedValueOnce(new Error('Order would immediately trigger.'));

    await fillPendingEntry({ stopLoss: '48000', takeProfit: '53000' });

    expect(mockEmitRiskAlert).toHaveBeenCalledTimes(1);
    expect(mockEmitRiskAlert).toHaveBeenCalledWith(
      'wallet-1',
      protectionFailedAlert('Take profit was not placed: Order would immediately trigger.'),
    );
  });

  it('raises one alert per refused order when both the stop loss and the take profit fail', async () => {
    mockCreateStopLossOrder.mockRejectedValueOnce(new Error('stop loss refused'));
    mockCreateTakeProfitOrder.mockRejectedValueOnce(new Error('take profit refused'));

    await fillPendingEntry({ stopLoss: '48000', takeProfit: '53000' });

    expect(mockEmitRiskAlert.mock.calls).toEqual([
      ['wallet-1', protectionFailedAlert('Stop loss was not placed: stop loss refused')],
      ['wallet-1', protectionFailedAlert('Take profit was not placed: take profit refused')],
    ]);
  });

  it('still opens the position when its stop loss is refused', async () => {
    mockCreateStopLossOrder.mockRejectedValueOnce(new Error('stop loss refused'));

    await fillPendingEntry({ stopLoss: '48000' });

    expect(mockEmitPositionUpdate).toHaveBeenCalledWith('wallet-1', expect.objectContaining({ id: 'pending-1', status: 'open' }));
  });

  it('raises an alert for each independent protection order that was not placed', async () => {
    mockPlaceIndependentProtection.mockResolvedValueOnce({
      errors: ['Stop loss was not placed: stop loss refused', 'Take profit was not placed: take profit refused'],
    });

    await fillPendingEntry({}, { protectionMode: 'INDEPENDENT', stopLossIntent: '48000', takeProfitIntent: '53000' });

    expect(mockEmitRiskAlert.mock.calls).toEqual([
      ['wallet-1', protectionFailedAlert('Stop loss was not placed: stop loss refused')],
      ['wallet-1', protectionFailedAlert('Take profit was not placed: take profit refused')],
    ]);
  });

  it('raises no risk alert when every protection order is placed', async () => {
    await fillPendingEntry({ stopLoss: '48000', takeProfit: '53000' });

    expect(mockCreateStopLossOrder).toHaveBeenCalledTimes(1);
    expect(mockCreateTakeProfitOrder).toHaveBeenCalledTimes(1);
    expect(mockEmitRiskAlert).not.toHaveBeenCalled();
  });
});
