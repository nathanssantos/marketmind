import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import {
  createAuthenticatedUser,
  createTestOrder,
  createTestTradeExecution,
  createTestWallet,
} from '../helpers/test-fixtures';

const fakeExchange = vi.hoisted(() => {
  const FILL_TIME = 1766780000000;
  const FIRST_ORDER_ID = 9000;

  const state = {
    requests: [] as string[],
    positionAmt: 0,
    liveAlgoOrders: new Map<string, { type: string; triggerPrice: string }>(),
    restingOrders: new Map<string, { price: string }>(),
    lastOrderId: FIRST_ORDER_ID,
  };

  const nextOrderId = (): string => {
    state.lastOrderId += 1;
    return String(state.lastOrderId);
  };

  const exchangeClient = {
    getPosition: async () => ({ positionAmt: String(state.positionAmt), entryPrice: '50000' }),
    submitOrder: vi.fn(async (params: { symbol: string; side: 'BUY' | 'SELL'; type: string; quantity: string | number }) => {
      state.requests.push(`order ${params.type} ${params.side}`);
      const quantity = Number(params.quantity);
      state.positionAmt = params.side === 'SELL' ? state.positionAmt - quantity : state.positionAmt + quantity;
      return {
        orderId: nextOrderId(),
        symbol: params.symbol,
        status: 'FILLED',
        side: params.side,
        type: params.type,
        price: '0',
        avgPrice: '50500',
        origQty: String(params.quantity),
        executedQty: String(params.quantity),
        reduceOnly: true,
        time: FILL_TIME,
        updateTime: FILL_TIME,
      };
    }),
    submitAlgoOrder: vi.fn(
      async (params: { symbol: string; side: 'BUY' | 'SELL'; type: string; triggerPrice: string; quantity: string }) => {
        state.requests.push(`algo ${params.type}`);
        const algoId = nextOrderId();
        state.liveAlgoOrders.set(algoId, { type: params.type, triggerPrice: params.triggerPrice });
        return {
          algoId,
          symbol: params.symbol,
          side: params.side,
          type: params.type,
          triggerPrice: params.triggerPrice,
          quantity: params.quantity,
          createTime: FILL_TIME,
          updateTime: FILL_TIME,
        };
      },
    ),
    cancelAlgoOrder: vi.fn(async (algoId: string) => {
      state.requests.push('cancel algo');
      state.liveAlgoOrders.delete(algoId);
    }),
    cancelOrder: vi.fn(async (_symbol: string, orderId: string) => {
      state.requests.push('cancel order');
      state.restingOrders.delete(orderId);
    }),
  };

  const binanceClient = {
    cancelOrder: vi.fn(async ({ orderId }: { orderId: number }) => {
      state.requests.push('cancel order');
      state.restingOrders.delete(String(orderId));
      return {};
    }),
    getOrder: vi.fn(async ({ orderId }: { orderId: number }) => ({
      orderId,
      status: state.restingOrders.has(String(orderId)) ? 'NEW' : 'CANCELED',
      origQty: '0.01',
      executedQty: '0',
      avgPrice: '0',
    })),
    cancelAlgoOrder: vi.fn(async ({ algoId }: { algoId: number }) => {
      state.requests.push('cancel algo');
      state.liveAlgoOrders.delete(String(algoId));
      return {};
    }),
    submitNewOrder: vi.fn(
      async (params: { symbol: string; side: 'BUY' | 'SELL'; type: string; price?: number; quantity: number }) => {
        state.requests.push(`order ${params.type} ${params.side}`);
        const orderId = nextOrderId();
        state.restingOrders.set(orderId, { price: String(params.price) });
        return {
          orderId: Number(orderId),
          symbol: params.symbol,
          status: 'NEW',
          clientOrderId: 'moved-entry',
          price: String(params.price),
          avgPrice: '0',
          origQty: String(params.quantity),
          executedQty: '0',
          cumQuote: '0',
          timeInForce: 'GTC',
          type: params.type,
          reduceOnly: false,
          closePosition: false,
          side: params.side,
          positionSide: 'BOTH',
          stopPrice: '0',
          workingType: 'CONTRACT_PRICE',
          priceProtect: false,
          origType: params.type,
          updateTime: FILL_TIME,
        };
      },
    ),
  };

  return { state, exchangeClient, binanceClient, FIRST_ORDER_ID };
});

const symbolFilters = vi.hoisted(
  () => new Map([['BTCUSDT', { minNotional: 100, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
);

vi.mock('../../exchange', async () => {
  const actual = await vi.importActual<typeof import('../../exchange')>('../../exchange');
  return {
    ...actual,
    getFuturesClient: () => fakeExchange.exchangeClient,
    getSpotClient: () => fakeExchange.exchangeClient,
  };
});

vi.mock('../../services/binance/binance-futures-client', async () => {
  const actual = await vi.importActual<typeof import('../../services/binance/binance-futures-client')>(
    '../../services/binance/binance-futures-client',
  );
  return { ...actual, createBinanceFuturesClient: () => fakeExchange.binanceClient };
});

vi.mock('../../services/auto-trading/min-notional-filter', async () => {
  const actual = await vi.importActual<typeof import('../../services/auto-trading/min-notional-filter')>(
    '../../services/auto-trading/min-notional-filter',
  );
  return {
    ...actual,
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => symbolFilters }),
  };
});

import { executeExit } from '../../services/position-monitor/exit-execution';

const POSITION_QUANTITY = 0.01;
const STOP_LOSS_ALGO_ID = '7001';
const RESTING_ENTRY_ORDER_ID = '7002';
const RESTING_ENTRY_PRICE = '48000';
const MOVED_ENTRY_PRICE = 47500;

type WalletType = 'live' | 'testnet' | 'paper';

const createWalletOfType = (userId: string, walletType: WalletType) =>
  walletType === 'paper'
    ? createTestWallet({ userId, walletType })
    : createTestWallet({ userId, walletType, apiKey: 'encrypted-api-key', apiSecret: 'encrypted-api-secret' });

const setupOpenPosition = async (walletType: WalletType, options: { stopLossAlgoId?: string } = {}) => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createWalletOfType(user.id, walletType);
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    quantity: String(POSITION_QUANTITY),
    entryPrice: '50000',
    stopLoss: options.stopLossAlgoId ? '49000' : null,
    stopLossAlgoId: options.stopLossAlgoId ?? null,
  });
  fakeExchange.state.positionAmt = POSITION_QUANTITY;
  if (options.stopLossAlgoId) {
    fakeExchange.state.liveAlgoOrders.set(options.stopLossAlgoId, { type: 'STOP_MARKET', triggerPrice: '49000' });
  }
  return { user, wallet, execution, caller: createAuthenticatedCaller(user, session) };
};

const setupPendingLimitEntry = async (walletType: WalletType) => {
  const db = getTestDatabase();
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createWalletOfType(user.id, walletType);
  await createTestOrder({
    userId: user.id,
    walletId: wallet.id,
    orderId: RESTING_ENTRY_ORDER_ID,
    type: 'LIMIT',
    status: 'NEW',
    price: RESTING_ENTRY_PRICE,
  });
  const pending = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    quantity: String(POSITION_QUANTITY),
    entryPrice: RESTING_ENTRY_PRICE,
    status: 'pending',
  });
  await db
    .update(tradeExecutions)
    .set({ entryOrderId: RESTING_ENTRY_ORDER_ID, entryOrderType: 'LIMIT', limitEntryPrice: RESTING_ENTRY_PRICE })
    .where(eq(tradeExecutions.id, pending.id));
  fakeExchange.state.restingOrders.set(RESTING_ENTRY_ORDER_ID, { price: RESTING_ENTRY_PRICE });
  return { wallet, pending, caller: createAuthenticatedCaller(user, session) };
};

const readExecution = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  return row;
};

describe('the wallet type alone decides whether an action reaches the exchange', () => {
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
    fakeExchange.state.requests = [];
    fakeExchange.state.positionAmt = 0;
    fakeExchange.state.liveAlgoOrders.clear();
    fakeExchange.state.restingOrders.clear();
    fakeExchange.state.lastOrderId = fakeExchange.FIRST_ORDER_ID;
  });

  describe.each(['live', 'testnet'] as const)('%s wallet', (walletType) => {
    it('closes the position on the exchange from the manual close', async () => {
      const { execution, caller } = await setupOpenPosition(walletType);

      const result = await caller.trading.closeTradeExecution({ id: execution.id });

      expect(fakeExchange.state.positionAmt).toBe(0);
      const closed = await readExecution(execution.id);
      expect(closed?.status).toBe('closed');
      expect(closed?.exitOrderId).toBe(result.exitOrderId);
      expect(result.exitOrderId).not.toBeNull();
    });

    it('places the new stop loss on the exchange from the SL/TP update', async () => {
      const { execution, caller } = await setupOpenPosition(walletType);

      await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: 49000 });

      const liveStops = [...fakeExchange.state.liveAlgoOrders.entries()];
      expect(liveStops).toHaveLength(1);
      expect(liveStops[0]?.[1]).toEqual({ type: 'STOP_MARKET', triggerPrice: '49000' });
      const updated = await readExecution(execution.id);
      expect(updated?.stopLossAlgoId).toBe(liveStops[0]?.[0]);
    });

    it('closes the position on the exchange from the software stop', async () => {
      const { execution } = await setupOpenPosition(walletType);

      await executeExit(execution, 49000, 'STOP_LOSS');

      expect(fakeExchange.state.positionAmt).toBe(0);
      const closed = await readExecution(execution.id);
      expect(closed?.status).toBe('closed');
      expect(closed?.exitOrderId).not.toBeNull();
    });

    it('closes a position row on the exchange from the position close', async () => {
      const { caller, wallet } = await setupOpenPosition(walletType);
      const position = await caller.trading.createPosition({
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        entryQty: String(POSITION_QUANTITY),
      });

      const result = await caller.trading.closePosition({ id: position.id });

      expect(fakeExchange.state.positionAmt).toBe(0);
      expect(result.exitOrderId).not.toBeNull();
    });

    it('cancels the stop loss on the exchange when the protection order is cancelled', async () => {
      const { execution, caller } = await setupOpenPosition(walletType, { stopLossAlgoId: STOP_LOSS_ALGO_ID });

      await caller.trading.cancelIndividualProtectionOrder({ executionIds: [execution.id], type: 'stopLoss' });

      expect(fakeExchange.state.liveAlgoOrders.has(STOP_LOSS_ALGO_ID)).toBe(false);
      expect((await readExecution(execution.id))?.stopLossAlgoId).toBeNull();
    });

    it('cancels the resting entry order on the exchange when the pending execution is cancelled', async () => {
      const { pending, caller } = await setupPendingLimitEntry(walletType);

      await caller.trading.cancelTradeExecution({ id: pending.id });

      expect(fakeExchange.state.restingOrders.has(RESTING_ENTRY_ORDER_ID)).toBe(false);
      expect((await readExecution(pending.id))?.status).toBe('cancelled');
    });

    it('replaces the resting entry order on the exchange when the pending entry is moved', async () => {
      const { pending, caller } = await setupPendingLimitEntry(walletType);

      const result = await caller.trading.updatePendingEntry({ id: pending.id, newPrice: MOVED_ENTRY_PRICE });

      expect(fakeExchange.state.restingOrders.has(RESTING_ENTRY_ORDER_ID)).toBe(false);
      expect([...fakeExchange.state.restingOrders.values()]).toEqual([{ price: String(MOVED_ENTRY_PRICE) }]);
      expect(result.newOrderId).not.toBeNull();
      expect((await readExecution(pending.id))?.entryOrderId).toBe(result.newOrderId);
    });
  });

  describe('paper wallet', () => {
    it('simulates the manual close without any exchange request', async () => {
      const { execution, caller } = await setupOpenPosition('paper');

      const result = await caller.trading.closeTradeExecution({ id: execution.id, exitPrice: '50500' });

      expect(fakeExchange.state.requests).toEqual([]);
      expect(result.exitOrderId).toBeNull();
      expect((await readExecution(execution.id))?.status).toBe('closed');
    });

    it('stores the new stop loss without any exchange request', async () => {
      const { execution, caller } = await setupOpenPosition('paper');

      await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: 49000 });

      expect(fakeExchange.state.requests).toEqual([]);
      const updated = await readExecution(execution.id);
      expect(parseFloat(updated?.stopLoss ?? '0')).toBe(49000);
      expect(updated?.stopLossAlgoId).toBeNull();
    });

    it('simulates the software stop without any exchange request', async () => {
      const { execution } = await setupOpenPosition('paper');

      await executeExit(execution, 49000, 'STOP_LOSS');

      expect(fakeExchange.state.requests).toEqual([]);
      const closed = await readExecution(execution.id);
      expect(closed?.status).toBe('closed');
      expect(closed?.exitOrderId).toBeNull();
    });

    it('simulates the position close without any exchange request', async () => {
      const { caller, wallet } = await setupOpenPosition('paper');
      const position = await caller.trading.createPosition({
        walletId: wallet.id,
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryPrice: '50000',
        entryQty: String(POSITION_QUANTITY),
      });

      const result = await caller.trading.closePosition({ id: position.id, exitPrice: '50500' });

      expect(fakeExchange.state.requests).toEqual([]);
      expect(result.exitOrderId).toBeNull();
    });

    it('clears a protection order without any exchange request', async () => {
      const { execution, caller } = await setupOpenPosition('paper', { stopLossAlgoId: STOP_LOSS_ALGO_ID });

      await caller.trading.cancelIndividualProtectionOrder({ executionIds: [execution.id], type: 'stopLoss' });

      expect(fakeExchange.state.requests).toEqual([]);
      expect((await readExecution(execution.id))?.stopLossAlgoId).toBeNull();
    });

    it('cancels a pending execution without any exchange request', async () => {
      const { pending, caller } = await setupPendingLimitEntry('paper');

      await caller.trading.cancelTradeExecution({ id: pending.id });

      expect(fakeExchange.state.requests).toEqual([]);
      expect((await readExecution(pending.id))?.status).toBe('cancelled');
    });

    it('moves a pending entry without any exchange request', async () => {
      const { pending, caller } = await setupPendingLimitEntry('paper');

      const result = await caller.trading.updatePendingEntry({ id: pending.id, newPrice: MOVED_ENTRY_PRICE });

      expect(fakeExchange.state.requests).toEqual([]);
      expect(result.newOrderId).toBeNull();
      expect(parseFloat((await readExecution(pending.id))?.limitEntryPrice ?? '0')).toBe(MOVED_ENTRY_PRICE);
    });
  });
});
