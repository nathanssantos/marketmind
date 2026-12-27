import type { USDMClient, WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const mockEmitPositionUpdate = vi.fn();

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: mockEmitPositionUpdate,
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitWalletUpdate: vi.fn(),
    emitRiskAlert: vi.fn(),
    emitTradeNotification: vi.fn(),
    emitPositionClosed: vi.fn(),
  })),
}));

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

vi.mock('../../services/position-sync', () => ({
  positionSyncService: { syncWallet: vi.fn() },
}));

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({ emitPositionClosed: vi.fn() })),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesAccountUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const LIMIT_ORDER_ID = 912345670001;
const LIMIT_PRICE = '49000';
const QUANTITY = '0.003';
const ENTRY_FEE = '0.0294';
const COMMISSION_ASSET = 'USDT';
const EXCHANGE_BREAK_EVEN = '49009.8';
const LIQUIDATION_PRICE = '41000.5';
const WALLET_BALANCE_BEFORE = '1000';
const WALLET_BALANCE_AFTER_FEE = '999.9706';
const LEVERAGE = 10;
const EVENT_TIME = 1_782_000_000_000;

type ExchangePositionRow = Awaited<ReturnType<USDMClient['getPositionsV3']>>[number];
type ExchangeTradeRow = Awaited<ReturnType<USDMClient['getAccountTrades']>>[number];

const exchange = {
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
};

const filledPositionOnExchange = {
  symbol: SYMBOL,
  positionSide: 'BOTH',
  positionAmt: QUANTITY,
  entryPrice: LIMIT_PRICE,
  breakEvenPrice: EXCHANGE_BREAK_EVEN,
  markPrice: LIMIT_PRICE,
  unRealizedProfit: '0',
  liquidationPrice: LIQUIDATION_PRICE,
  isolatedMargin: '0',
  notional: '147',
  isolatedWallet: '0',
  updateTime: EVENT_TIME,
} as unknown as ExchangePositionRow;

const entryTradeOnExchange = {
  symbol: SYMBOL,
  orderId: LIMIT_ORDER_ID,
  side: 'BUY',
  price: LIMIT_PRICE,
  qty: QUANTITY,
  commission: ENTRY_FEE,
  commissionAsset: COMMISSION_ASSET,
  realizedPnl: '0',
  time: EVENT_TIME,
} as unknown as ExchangeTradeRow;

const limitOrderFilled = (): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    s: SYMBOL,
    c: 'limit-entry',
    S: 'BUY',
    o: 'LIMIT',
    f: 'GTC',
    q: QUANTITY,
    p: LIMIT_PRICE,
    ap: LIMIT_PRICE,
    sp: '0',
    x: 'TRADE',
    X: 'FILLED',
    i: LIMIT_ORDER_ID,
    l: QUANTITY,
    z: QUANTITY,
    L: LIMIT_PRICE,
    n: ENTRY_FEE,
    N: COMMISSION_ASSET,
    T: EVENT_TIME,
    t: 1,
    rp: '0',
    ps: 'BOTH',
  },
});

const accountUpdateAfterTheFill = (): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  a: {
    m: 'ORDER',
    B: [{ a: 'USDT', wb: WALLET_BALANCE_AFTER_FEE, cw: WALLET_BALANCE_AFTER_FEE, bc: '0' }],
    P: [{ s: SYMBOL, pa: QUANTITY, ep: LIMIT_PRICE, bep: EXCHANGE_BREAK_EVEN, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }],
  },
});

const placeLimitEntry = async () => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
    initialBalance: WALLET_BALANCE_BEFORE,
  });
  await createTestOrder({
    userId: user.id,
    walletId: wallet.id,
    orderId: String(LIMIT_ORDER_ID),
    side: 'BUY',
    type: 'LIMIT',
    price: LIMIT_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: LIMIT_PRICE,
    limitEntryPrice: LIMIT_PRICE,
    quantity: QUANTITY,
    entryOrderId: String(LIMIT_ORDER_ID),
    entryOrderType: 'LIMIT',
    status: 'pending',
    openedAt: new Date(EVENT_TIME),
    marketType: 'FUTURES',
    leverage: LEVERAGE,
  });
  return { wallet, executionId };
};

const expectOpenExecutionWithExchangeBreakEven = async (walletId: string, executionId: string): Promise<void> => {
  const executions = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId));
  expect(executions).toHaveLength(1);
  const [execution] = executions;
  expect(execution).toMatchObject({ id: executionId, status: 'open', commissionAsset: COMMISSION_ASSET });
  expect(parseFloat(execution!.entryFee ?? '0')).toBe(parseFloat(ENTRY_FEE));
  expect(parseFloat(execution!.liquidationPrice ?? '0')).toBe(parseFloat(LIQUIDATION_PRICE));
  expect(parseFloat(execution!.breakevenPrice ?? '0')).toBe(parseFloat(EXCHANGE_BREAK_EVEN));
};

describe('LIMIT entry that fills on a live futures wallet', () => {
  let stream: BinanceFuturesUserStreamService;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.getPositionsV3.mockResolvedValue([filledPositionOnExchange]);
    exchange.getAccountTrades.mockResolvedValue([entryTradeOnExchange]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [] });
    stream = new BinanceFuturesUserStreamService();
  });

  afterEach(() => {
    stream.stop();
  });

  const connect = (walletId: string): void => {
    stream.connections.set(walletId, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: exchange as unknown as USDMClient,
    });
  };

  it('stores the exchange break-even when the account update arrives before the fill event, as the exchange sends them', async () => {
    const { wallet, executionId } = await placeLimitEntry();
    connect(wallet.id);

    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFill());
    await handleOrderUpdate(stream, wallet.id, limitOrderFilled());

    await expectOpenExecutionWithExchangeBreakEven(wallet.id, executionId);
    const openUpdates = mockEmitPositionUpdate.mock.calls.filter(([, payload]) => payload.id === executionId && payload.status === 'open');
    expect(parseFloat(openUpdates.at(-1)?.[1].breakevenPrice)).toBe(parseFloat(EXCHANGE_BREAK_EVEN));
  });

  it('ends with the same break-even when the fill event arrives before the account update', async () => {
    const { wallet, executionId } = await placeLimitEntry();
    connect(wallet.id);

    await handleOrderUpdate(stream, wallet.id, limitOrderFilled());
    await handleAccountUpdate(stream, wallet.id, accountUpdateAfterTheFill());

    await expectOpenExecutionWithExchangeBreakEven(wallet.id, executionId);
  });

  it('opens without a break-even when the exchange does not report one', async () => {
    const { wallet, executionId } = await placeLimitEntry();
    connect(wallet.id);
    exchange.getPositionsV3.mockResolvedValue([{ ...filledPositionOnExchange, breakEvenPrice: '0' }]);

    await handleOrderUpdate(stream, wallet.id, limitOrderFilled());

    const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
    expect(execution).toMatchObject({ status: 'open', breakevenPrice: null });
  });
});
