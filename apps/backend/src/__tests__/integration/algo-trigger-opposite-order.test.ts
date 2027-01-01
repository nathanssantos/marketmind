import type { USDMClient, WebsocketClient } from 'binance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: vi.fn(),
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitRiskAlert: vi.fn(),
    emitTradeNotification: vi.fn(),
  })),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

vi.mock('../../services/position-sync/position-sync', () => ({
  positionSyncService: { syncWallet: vi.fn() },
}));

vi.mock('../../services/binance/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import type { FuturesAlgoOrderUpdate } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.003';
const STOP_LOSS_ID = 700001;
const TAKE_PROFIT_ID = 700002;
const REPLACEMENT_STOP_ID = '700003';
const UNKNOWN_ORDER = { code: -2011, msg: 'Unknown order sent.' };
const EVENT_TIME = 1_782_000_000_000;

type ProtectionKind = 'ALGO' | 'REGULAR';
type ProtectionLeg = 'STOP_LOSS' | 'TAKE_PROFIT';

const algoOrdersOnTheExchange = new Set<number>();
const regularOrdersOnTheExchange = new Set<number>();

const exchange = {
  cancelAlgoOrder: vi.fn(async ({ algoId }: { algoId: number }) => {
    if (!algoOrdersOnTheExchange.delete(algoId)) throw UNKNOWN_ORDER;
    return {};
  }),
  cancelOrder: vi.fn(async ({ orderId }: { symbol: string; orderId: number }) => {
    if (!regularOrdersOnTheExchange.delete(orderId)) throw UNKNOWN_ORDER;
    return {};
  }),
};

const protectionAlgoTriggered = (leg: ProtectionLeg): FuturesAlgoOrderUpdate => ({
  e: 'ALGO_UPDATE',
  E: EVENT_TIME,
  T: EVENT_TIME,
  o: {
    aid: leg === 'STOP_LOSS' ? STOP_LOSS_ID : TAKE_PROFIT_ID,
    caid: 'client-protection-algo',
    at: 'CONDITIONAL',
    s: SYMBOL,
    S: 'SELL',
    o: leg === 'STOP_LOSS' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET',
    ps: 'BOTH',
    f: 'GTC',
    q: QUANTITY,
    X: 'TRIGGERED',
    ai: '',
    ap: '0',
    aq: '0',
    tp: '48800',
    p: '0',
    wt: 'CONTRACT_PRICE',
    R: true,
    cp: false,
    pP: false,
  },
});

const placeOnTheExchange = (kind: ProtectionKind, orderId: number): void => {
  if (kind === 'ALGO') algoOrdersOnTheExchange.add(orderId);
  else regularOrdersOnTheExchange.add(orderId);
};

const openPositionProtectedBy = async (protection: { stopLoss: ProtectionKind; takeProfit: ProtectionKind }) => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  for (const orderId of [STOP_LOSS_ID, TAKE_PROFIT_ID]) {
    await createTestOrder({ userId: user.id, walletId: wallet.id, orderId: String(orderId), side: 'SELL', type: 'STOP_MARKET', status: 'NEW', executedQty: '0', origQty: QUANTITY });
  }
  placeOnTheExchange(protection.stopLoss, STOP_LOSS_ID);
  placeOnTheExchange(protection.takeProfit, TAKE_PROFIT_ID);
  await getTestDatabase().insert(tradeExecutions).values({
    id: generateEntityId(),
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: '49300',
    quantity: QUANTITY,
    stopLoss: '48800',
    takeProfit: '50300',
    stopLossAlgoId: protection.stopLoss === 'ALGO' ? String(STOP_LOSS_ID) : null,
    stopLossOrderId: protection.stopLoss === 'REGULAR' ? String(STOP_LOSS_ID) : null,
    takeProfitAlgoId: protection.takeProfit === 'ALGO' ? String(TAKE_PROFIT_ID) : null,
    takeProfitOrderId: protection.takeProfit === 'REGULAR' ? String(TAKE_PROFIT_ID) : null,
    status: 'open',
    openedAt: new Date(EVENT_TIME),
    marketType: 'FUTURES',
    leverage: 10,
  });
  return wallet;
};

describe('opposite protection order when a protection algo triggers', () => {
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
    algoOrdersOnTheExchange.clear();
    regularOrdersOnTheExchange.clear();
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'verifyAlgoFillProcessed').mockResolvedValue(undefined);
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

  it('cancels a regular take profit order when the stop loss algo triggers', async () => {
    const wallet = await openPositionProtectedBy({ stopLoss: 'ALGO', takeProfit: 'REGULAR' });
    connect(wallet.id);

    await handleAlgoOrderUpdate(stream, wallet.id, protectionAlgoTriggered('STOP_LOSS'));

    expect(regularOrdersOnTheExchange.has(TAKE_PROFIT_ID)).toBe(false);
    expect(exchange.cancelOrder).toHaveBeenCalledWith({ symbol: SYMBOL, orderId: TAKE_PROFIT_ID });
  });

  it('cancels a regular stop loss order when the take profit algo triggers', async () => {
    const wallet = await openPositionProtectedBy({ stopLoss: 'REGULAR', takeProfit: 'ALGO' });
    connect(wallet.id);

    await handleAlgoOrderUpdate(stream, wallet.id, protectionAlgoTriggered('TAKE_PROFIT'));

    expect(regularOrdersOnTheExchange.has(STOP_LOSS_ID)).toBe(false);
    expect(exchange.cancelOrder).toHaveBeenCalledWith({ symbol: SYMBOL, orderId: STOP_LOSS_ID });
  });

  it('cancels an algo take profit order through the algo endpoint when the stop loss algo triggers', async () => {
    const wallet = await openPositionProtectedBy({ stopLoss: 'ALGO', takeProfit: 'ALGO' });
    connect(wallet.id);

    await handleAlgoOrderUpdate(stream, wallet.id, protectionAlgoTriggered('STOP_LOSS'));

    expect(algoOrdersOnTheExchange.has(TAKE_PROFIT_ID)).toBe(false);
    expect(exchange.cancelOrder).not.toHaveBeenCalled();
  });

  it('keeps the link of a stop that replaced the triggered one meanwhile', async () => {
    const wallet = await openPositionProtectedBy({ stopLoss: 'ALGO', takeProfit: 'ALGO' });
    connect(wallet.id);
    exchange.cancelAlgoOrder.mockImplementationOnce(async () => {
      await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId: REPLACEMENT_STOP_ID });
      return {};
    });

    await handleAlgoOrderUpdate(stream, wallet.id, protectionAlgoTriggered('STOP_LOSS'));

    const [row] = await getTestDatabase().select().from(tradeExecutions);
    expect(row).toMatchObject({ exitReason: 'STOP_LOSS', stopLossAlgoId: REPLACEMENT_STOP_ID });
  });
});
