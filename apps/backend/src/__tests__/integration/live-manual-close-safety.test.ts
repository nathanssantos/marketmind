import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const fakeExchange = vi.hoisted(() => {
  const QUANTITY_STEP_DECIMALS = 3;
  const PRECISION_ERROR_CODE = -1111;
  const INSUFFICIENT_BALANCE_ERROR_CODE = -2010;
  const FILL_TIME = 1766780000000;

  const state = {
    liveFuturesAlgoOrders: new Set<string>(),
    openSpotOrders: new Set<string>(),
    futuresPositionAmt: '0.01',
    futuresCloseRejection: null as Error | null,
    futuresCloseQuantities: [] as string[],
    futuresCloseOrderId: null as string | null,
    nextOrderId: 5000,
  };

  const decimalsOf = (quantity: string): number => quantity.split('.')[1]?.length ?? 0;

  const futures = {
    getPosition: async () => ({ positionAmt: state.futuresPositionAmt, entryPrice: '50000' }),
    submitOrder: vi.fn(async (params: { symbol: string; side: 'BUY' | 'SELL'; quantity: string }) => {
      if (state.futuresCloseRejection) throw state.futuresCloseRejection;
      if (decimalsOf(params.quantity) > QUANTITY_STEP_DECIMALS) {
        throw Object.assign(new Error('Precision is over the maximum defined for this asset.'), {
          code: PRECISION_ERROR_CODE,
        });
      }
      state.futuresCloseQuantities.push(params.quantity);
      state.nextOrderId += 1;
      return {
        orderId: state.futuresCloseOrderId ?? String(state.nextOrderId),
        symbol: params.symbol,
        status: 'FILLED',
        side: params.side,
        type: 'MARKET',
        price: '0',
        avgPrice: '50500',
        origQty: params.quantity,
        executedQty: params.quantity,
        reduceOnly: true,
        time: FILL_TIME,
        updateTime: FILL_TIME,
      };
    }),
    cancelAlgoOrder: vi.fn(async (algoId: string) => {
      state.liveFuturesAlgoOrders.delete(algoId);
    }),
    cancelOrder: vi.fn(),
  };

  const spot = {
    submitOrder: vi.fn(async (params: { symbol: string; side: 'BUY' | 'SELL'; quantity: number }) => {
      if (state.openSpotOrders.size > 0) {
        throw Object.assign(new Error('Account has insufficient balance for requested action.'), {
          code: INSUFFICIENT_BALANCE_ERROR_CODE,
        });
      }
      state.nextOrderId += 1;
      return {
        orderId: String(state.nextOrderId),
        symbol: params.symbol,
        side: params.side,
        type: 'MARKET',
        status: 'FILLED',
        price: '0.00000000',
        origQty: String(params.quantity),
        executedQty: String(params.quantity),
        time: FILL_TIME,
        updateTime: FILL_TIME,
      };
    }),
    cancelOrder: vi.fn(async (_symbol: string, orderId: string) => {
      state.openSpotOrders.delete(orderId);
      return { orderId, symbol: 'BTCUSDT', status: 'CANCELED' };
    }),
  };

  return { state, futures, spot };
});

const symbolFilters = vi.hoisted(
  () => new Map([['BTCUSDT', { minNotional: 100, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
);

vi.mock('../../exchange', async () => {
  const actual = await vi.importActual<typeof import('../../exchange')>('../../exchange');
  return {
    ...actual,
    getFuturesClient: () => fakeExchange.futures,
    getSpotClient: () => fakeExchange.spot,
  };
});

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: () => ({
    cancelAlgoOrder: ({ algoId }: { algoId: number }) => fakeExchange.futures.cancelAlgoOrder(String(algoId)),
  }),
}));

vi.mock('../../services/min-notional-filter', async () => {
  const actual = await vi.importActual<typeof import('../../services/min-notional-filter')>(
    '../../services/min-notional-filter',
  );
  return {
    ...actual,
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => symbolFilters }),
  };
});

const STOP_LOSS_ALGO_ID = '7101';
const TAKE_PROFIT_ALGO_ID = '7102';
const ORDER_ID_COLUMN_LENGTH = 40;
const ORDER_ID_TOO_LONG_TO_STORE = '9'.repeat(ORDER_ID_COLUMN_LENGTH + 1);
const SPOT_STOP_LOSS_ORDER_ID = 'spot-sl-1';
const SPOT_TAKE_PROFIT_ORDER_ID = 'spot-tp-1';

const createExchangeWallet = (userId: string, marketType: 'FUTURES' | 'SPOT' = 'FUTURES') =>
  createTestWallet({
    userId,
    walletType: marketType === 'SPOT' ? 'testnet' : 'live',
    marketType,
    apiKey: 'encrypted-api-key',
    apiSecret: 'encrypted-api-secret',
  });

describe('manual close of a live position', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await cleanupTables();
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    fakeExchange.state.liveFuturesAlgoOrders.clear();
    fakeExchange.state.openSpotOrders.clear();
    fakeExchange.state.futuresPositionAmt = '0.01';
    fakeExchange.state.futuresCloseRejection = null;
    fakeExchange.state.futuresCloseQuantities = [];
    fakeExchange.state.futuresCloseOrderId = null;
  });

  it('closes sibling futures executions whose quantities add up to a float off the symbol step', async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id);
    const first = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, quantity: '0.1' });
    const second = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, quantity: '0.2' });
    fakeExchange.state.futuresPositionAmt = '0.3';

    await createAuthenticatedCaller(user, session).trading.closeTradeExecution({ id: first.id });

    expect(fakeExchange.state.futuresCloseQuantities).toEqual(['0.3']);

    const walletExecutions = await db.select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
    expect(walletExecutions.map((execution) => execution.id).sort()).toEqual([first.id, second.id].sort());
    expect(walletExecutions.map((execution) => execution.status)).toEqual(['closed', 'closed']);
  });

  it('keeps the futures stop loss and take profit on the exchange when the close is rejected', async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id);
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      quantity: '0.01',
      stopLoss: '49000',
      stopLossAlgoId: STOP_LOSS_ALGO_ID,
      takeProfit: '52000',
      takeProfitAlgoId: TAKE_PROFIT_ALGO_ID,
    });
    fakeExchange.state.liveFuturesAlgoOrders.add(STOP_LOSS_ALGO_ID).add(TAKE_PROFIT_ALGO_ID);
    fakeExchange.state.futuresCloseRejection = new Error('Margin is insufficient.');

    await expect(
      createAuthenticatedCaller(user, session).trading.closeTradeExecution({ id: execution.id }),
    ).rejects.toThrow(TRPCError);

    expect([...fakeExchange.state.liveFuturesAlgoOrders].sort()).toEqual([STOP_LOSS_ALGO_ID, TAKE_PROFIT_ALGO_ID]);

    const [stillOpen] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    expect(stillOpen?.status).toBe('open');
    expect(stillOpen?.stopLossAlgoId).toBe(STOP_LOSS_ALGO_ID);
    expect(stillOpen?.takeProfitAlgoId).toBe(TAKE_PROFIT_ALGO_ID);
  });

  it('cancels the futures stop loss and take profit once the close is filled', async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id);
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      quantity: '0.01',
      stopLoss: '49000',
      stopLossAlgoId: STOP_LOSS_ALGO_ID,
      takeProfit: '52000',
      takeProfitAlgoId: TAKE_PROFIT_ALGO_ID,
    });
    fakeExchange.state.liveFuturesAlgoOrders.add(STOP_LOSS_ALGO_ID).add(TAKE_PROFIT_ALGO_ID);

    await createAuthenticatedCaller(user, session).trading.closeTradeExecution({ id: execution.id });

    expect(fakeExchange.state.futuresCloseQuantities).toEqual(['0.01']);
    expect([...fakeExchange.state.liveFuturesAlgoOrders]).toEqual([]);

    const [closed] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    expect(closed?.status).toBe('closed');
    expect(closed?.stopLossAlgoId).toBeNull();
    expect(closed?.takeProfitAlgoId).toBeNull();
  });

  it('still cancels the futures stop loss and take profit when storing the filled close fails', async () => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id);
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      quantity: '0.01',
      stopLoss: '49000',
      stopLossAlgoId: STOP_LOSS_ALGO_ID,
      takeProfit: '52000',
      takeProfitAlgoId: TAKE_PROFIT_ALGO_ID,
    });
    fakeExchange.state.liveFuturesAlgoOrders.add(STOP_LOSS_ALGO_ID).add(TAKE_PROFIT_ALGO_ID);
    fakeExchange.state.futuresCloseOrderId = ORDER_ID_TOO_LONG_TO_STORE;

    await expect(
      createAuthenticatedCaller(user, session).trading.closeTradeExecution({ id: execution.id }),
    ).rejects.toThrow(TRPCError);

    expect(fakeExchange.state.futuresCloseQuantities).toEqual(['0.01']);
    await vi.waitFor(() => expect([...fakeExchange.state.liveFuturesAlgoOrders]).toEqual([]));
  });

  it('cancels the spot stop loss and take profit before the market sell, because open orders lock the balance', async () => {
    const db = getTestDatabase();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createExchangeWallet(user.id, 'SPOT');
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      quantity: '0.01',
      marketType: 'SPOT',
      stopLoss: '49000',
      stopLossOrderId: SPOT_STOP_LOSS_ORDER_ID,
      takeProfit: '52000',
      takeProfitOrderId: SPOT_TAKE_PROFIT_ORDER_ID,
    });
    fakeExchange.state.openSpotOrders.add(SPOT_STOP_LOSS_ORDER_ID).add(SPOT_TAKE_PROFIT_ORDER_ID);

    await createAuthenticatedCaller(user, session).trading.closeTradeExecution({
      id: execution.id,
      exitPrice: '50500',
    });

    expect([...fakeExchange.state.openSpotOrders]).toEqual([]);

    const [closed] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id));
    expect(closed?.status).toBe('closed');
  });
});
