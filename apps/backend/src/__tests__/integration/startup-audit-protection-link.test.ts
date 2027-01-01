import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import {
  createAuthenticatedUser,
  createTestAutoTradingConfig,
  createTestOrder,
  createTestTradeExecution,
  createTestWallet,
} from '../helpers/test-fixtures';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';

const mockGetPositions = vi.fn();
const algoOrderBook = createFakeFuturesExchange();

const exchangeClient = {
  cancelAlgoOrder: ({ algoId }: { algoId: number }) => algoOrderBook.client.cancelAlgoOrder(String(algoId)),
};

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: vi.fn(() => exchangeClient),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
  getOpenAlgoOrders: () => algoOrderBook.client.getOpenAlgoOrders(),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  getOpenOrders: vi.fn().mockResolvedValue([]),
  getAccountInfo: vi.fn().mockResolvedValue({ totalWalletBalance: '10000', availableBalance: '10000' }),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { runStartupAudit } from '../../services/startup-audit';

const SYMBOL = 'BTCUSDT';
const ORDER_QUANTITY = '0.01';
const ORDER_TRIGGER_PRICE = '48000';
const STORED_STOP_LOSS = '47000';
const STORED_TAKE_PROFIT = '55000';
const OTHER_QUANTITY = '0.004';
const POSITION_ENTRY_PRICE = '50000';

type OrderSide = 'BUY' | 'SELL';
type ProtectionType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
type TestWallet = Awaited<ReturnType<typeof createTestWallet>>;

interface OrderOnExchange {
  type: ProtectionType;
  side: OrderSide;
  reduceOnly?: boolean;
  closePosition?: boolean;
}

interface CandidateOrder {
  byHand?: boolean;
  triggerPrice?: string;
  quantity?: string;
}

const LINKED_ID_COLUMN = { STOP_MARKET: 'stopLossAlgoId', TAKE_PROFIT_MARKET: 'takeProfitAlgoId' } as const;

const placeOnExchange = ({ type, side, reduceOnly = false, closePosition = false }: OrderOnExchange) =>
  algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side, type, triggerPrice: ORDER_TRIGGER_PRICE, quantity: ORDER_QUANTITY, reduceOnly, closePosition });

const algoOrderIdsOnExchange = (): string[] =>
  [...algoOrderBook.openAlgoOrders('STOP_MARKET'), ...algoOrderBook.openAlgoOrders('TAKE_PROFIT_MARKET')].map((order) => order.algoId);

const createLiveFuturesWallet = async (options: { cancelsOrphans: boolean }): Promise<TestWallet> => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    marketType: 'FUTURES',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret',
  });
  if (!options.cancelsOrphans) return wallet;
  await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id });
  await getTestDatabase().update(autoTradingConfig).set({ autoCancelOrphans: true }).where(eq(autoTradingConfig.walletId, wallet.id));
  return wallet;
};

const letTheExchangeHoldAPosition = (side: PositionSide, quantity = ORDER_QUANTITY): void => {
  mockGetPositions.mockResolvedValue([{
    symbol: SYMBOL,
    positionAmt: side === 'LONG' ? quantity : `-${quantity}`,
    entryPrice: POSITION_ENTRY_PRICE,
    leverage: 1,
  }]);
};

const openPositionWithoutProtection = async (wallet: TestWallet, side: PositionSide) => {
  letTheExchangeHoldAPosition(side);
  return createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side });
};

const recordTicketOrderRow = async (wallet: TestWallet, algoId: string) =>
  createTestOrder({
    userId: wallet.userId,
    walletId: wallet.id,
    orderId: algoId,
    symbol: SYMBOL,
    side: 'SELL',
    type: 'STOP_MARKET',
    price: ORDER_TRIGGER_PRICE,
    origQty: ORDER_QUANTITY,
    executedQty: '0',
    status: 'NEW',
  });

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const readOpenExecutionsOf = async (walletId: string) =>
  getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open')));

describe('startup audit linking an exchange order as the protection of a position', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    algoOrderBook.reset();
    mockGetPositions.mockResolvedValue([]);
  });

  describe('for an open execution that has no protection linked', () => {
    it.each<{ positionSide: PositionSide; order: OrderOnExchange }>([
      { positionSide: 'LONG', order: { type: 'STOP_MARKET', side: 'SELL', reduceOnly: true } },
      { positionSide: 'LONG', order: { type: 'TAKE_PROFIT_MARKET', side: 'SELL', closePosition: true } },
      { positionSide: 'SHORT', order: { type: 'STOP_MARKET', side: 'BUY', reduceOnly: true } },
    ])('links a $order.type $order.side order that can only close a $positionSide position and leaves it on the exchange', async ({ positionSide, order }) => {
      const wallet = await createLiveFuturesWallet({ cancelsOrphans: true });
      const execution = await openPositionWithoutProtection(wallet, positionSide);
      const orderOnExchange = placeOnExchange(order);

      await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

      expect((await readExecution(execution.id))[LINKED_ID_COLUMN[order.type]]).toBe(orderOnExchange.algoId);
      expect(algoOrderIdsOnExchange()).toEqual([orderOnExchange.algoId]);
    });

    it.each<{ positionSide: PositionSide; order: OrderOnExchange; reason: string }>([
      { positionSide: 'LONG', order: { type: 'STOP_MARKET', side: 'SELL' }, reason: 'able to open a position' },
      { positionSide: 'LONG', order: { type: 'TAKE_PROFIT_MARKET', side: 'BUY' }, reason: 'able to open a position' },
      { positionSide: 'LONG', order: { type: 'STOP_MARKET', side: 'BUY', reduceOnly: true }, reason: 'on the opening side' },
      { positionSide: 'SHORT', order: { type: 'STOP_MARKET', side: 'SELL', closePosition: true }, reason: 'on the opening side' },
    ])('does not link a $order.type $order.side order $reason to a $positionSide position', async ({ positionSide, order }) => {
      const wallet = await createLiveFuturesWallet({ cancelsOrphans: false });
      const execution = await openPositionWithoutProtection(wallet, positionSide);
      const orderOnExchange = placeOnExchange(order);

      await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

      const row = await readExecution(execution.id);
      expect(row.stopLossAlgoId).toBeNull();
      expect(row.takeProfitAlgoId).toBeNull();
      expect(algoOrderIdsOnExchange()).toEqual([orderOnExchange.algoId]);
    });

    describe.each<{ type: ProtectionType; storedPrice: string }>([
      { type: 'STOP_MARKET', storedPrice: STORED_STOP_LOSS },
      { type: 'TAKE_PROFIT_MARKET', storedPrice: STORED_TAKE_PROFIT },
    ])('with two $type orders on the closing side', ({ type, storedPrice }) => {
      it.each<{ wanted: string; orders: [CandidateOrder, CandidateOrder] }>([
        { wanted: 'the one the app placed over one placed by hand that matches the row', orders: [{ triggerPrice: ORDER_TRIGGER_PRICE, quantity: OTHER_QUANTITY }, { byHand: true }] },
        { wanted: 'the one at the stored price when the app placed both', orders: [{}, { triggerPrice: ORDER_TRIGGER_PRICE }] },
        { wanted: 'the one for the stored quantity when the app placed both', orders: [{}, { quantity: OTHER_QUANTITY }] },
        { wanted: 'the one that matches the row when both were placed by hand', orders: [{ byHand: true }, { byHand: true, triggerPrice: ORDER_TRIGGER_PRICE, quantity: OTHER_QUANTITY }] },
      ])('links $wanted, in both orders of the list', async ({ orders: [wanted, other] }) => {
        for (const wantedComesFirst of [true, false]) {
          await cleanupTables();
          algoOrderBook.reset();
          const wallet = await createLiveFuturesWallet({ cancelsOrphans: false });
          letTheExchangeHoldAPosition('LONG');
          const execution = await createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', quantity: ORDER_QUANTITY, stopLoss: STORED_STOP_LOSS, takeProfit: STORED_TAKE_PROFIT });
          const place = ({ byHand = false, triggerPrice = storedPrice, quantity = ORDER_QUANTITY }: CandidateOrder) =>
            algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity, reduceOnly: true, ...(byHand ? { clientAlgoId: 'web_a1B2c3D4e5F6' } : {}) });
          const placed = wantedComesFirst ? { wanted: place(wanted), other: place(other) } : { other: place(other), wanted: place(wanted) };

          await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

          expect((await readExecution(execution.id))[LINKED_ID_COLUMN[type]]).toBe(placed.wanted.algoId);
        }
      });
    });
  });

  describe.each<{ type: ProtectionType; priceColumn: 'stopLoss' | 'takeProfit' }>([
    { type: 'STOP_MARKET', priceColumn: 'stopLoss' },
    { type: 'TAKE_PROFIT_MARKET', priceColumn: 'takeProfit' },
  ])('with two open executions on one symbol, $type', ({ type, priceColumn }) => {
    const linkedIdColumn = LINKED_ID_COLUMN[type];
    const QUANTITY_OF_BOTH = '0.02';
    const OWN_PRICE = '46000';
    const NEIGHBOUR_PRICE = '45000';
    const place = (triggerPrice: string, options: { byHand?: boolean } = {}) =>
      algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity: ORDER_QUANTITY, reduceOnly: true, ...(options.byHand ? { clientAlgoId: 'web_a1B2c3D4e5F6' } : {}) });
    const openExecution = (wallet: TestWallet, price: string, algoId?: string) =>
      createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', quantity: ORDER_QUANTITY, [priceColumn]: price, ...(algoId ? { [linkedIdColumn]: algoId } : {}) });

    it('links the free order even when the order of the other execution fits better', async () => {
      const wallet = await createLiveFuturesWallet({ cancelsOrphans: false });
      letTheExchangeHoldAPosition('LONG', QUANTITY_OF_BOTH);
      const neighbourOrder = place(OWN_PRICE);
      const freeOrder = place(NEIGHBOUR_PRICE, { byHand: true });
      const neighbour = await openExecution(wallet, OWN_PRICE, neighbourOrder.algoId);
      const execution = await openExecution(wallet, OWN_PRICE);

      const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

      expect(summary?.errors).toEqual([]);
      expect((await readExecution(execution.id))[linkedIdColumn]).toBe(freeOrder.algoId);
      expect((await readExecution(neighbour.id))[linkedIdColumn]).toBe(neighbourOrder.algoId);
    });

    it.each([{ ownerWrittenFirst: true }, { ownerWrittenFirst: false }])('links the only free order to the execution whose price it has, written first: $ownerWrittenFirst', async ({ ownerWrittenFirst }) => {
      const wallet = await createLiveFuturesWallet({ cancelsOrphans: false });
      letTheExchangeHoldAPosition('LONG', QUANTITY_OF_BOTH);
      const freeOrder = place(OWN_PRICE);
      const firstWritten = await openExecution(wallet, ownerWrittenFirst ? OWN_PRICE : NEIGHBOUR_PRICE);
      const lastWritten = await openExecution(wallet, ownerWrittenFirst ? NEIGHBOUR_PRICE : OWN_PRICE);
      const [owner, neighbour] = ownerWrittenFirst ? [firstWritten, lastWritten] : [lastWritten, firstWritten];

      const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['protection'] });

      expect(summary?.errors).toEqual([]);
      expect((await readExecution(owner.id))[linkedIdColumn]).toBe(freeOrder.algoId);
      expect((await readExecution(neighbour.id))[linkedIdColumn]).toBeNull();
    });
  });

  describe('for a position the app has no execution for', () => {
    it('links the reduce-only stop on the closing side to the execution it creates', async () => {
      const wallet = await createLiveFuturesWallet({ cancelsOrphans: false });
      letTheExchangeHoldAPosition('LONG');
      const stopOnExchange = placeOnExchange({ type: 'STOP_MARKET', side: 'SELL', reduceOnly: true });

      await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

      const [created] = await readOpenExecutionsOf(wallet.id);
      expect(created?.side).toBe('LONG');
      expect(created?.stopLossAlgoId).toBe(stopOnExchange.algoId);
    });

    it('does not link a reduce-only stop placed from the ticket to the execution it creates', async () => {
      const wallet = await createLiveFuturesWallet({ cancelsOrphans: false });
      letTheExchangeHoldAPosition('LONG');
      const ticketStop = placeOnExchange({ type: 'STOP_MARKET', side: 'SELL', reduceOnly: true });
      await recordTicketOrderRow(wallet, ticketStop.algoId);

      await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

      const [created] = await readOpenExecutionsOf(wallet.id);
      expect(created?.side).toBe('LONG');
      expect(created?.stopLossAlgoId).toBeNull();
      expect(algoOrderIdsOnExchange()).toEqual([ticketStop.algoId]);
    });

    it('still links a reduce-only stop that only another wallet has a ticket row for', async () => {
      const wallet = await createLiveFuturesWallet({ cancelsOrphans: false });
      const otherWallet = await createLiveFuturesWallet({ cancelsOrphans: false });
      letTheExchangeHoldAPosition('LONG');
      const stopOnExchange = placeOnExchange({ type: 'STOP_MARKET', side: 'SELL', reduceOnly: true });
      await recordTicketOrderRow(otherWallet, stopOnExchange.algoId);

      await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

      const [created] = await readOpenExecutionsOf(wallet.id);
      expect(created?.stopLossAlgoId).toBe(stopOnExchange.algoId);
    });

    it.each<{ order: OrderOnExchange; reason: string }>([
      { order: { type: 'STOP_MARKET', side: 'SELL' }, reason: 'able to open a position' },
      { order: { type: 'STOP_MARKET', side: 'BUY', reduceOnly: true }, reason: 'on the opening side' },
    ])('does not link a $order.type $order.side order $reason to the execution it creates', async ({ order }) => {
      const wallet = await createLiveFuturesWallet({ cancelsOrphans: false });
      letTheExchangeHoldAPosition('LONG');
      placeOnExchange(order);

      await runStartupAudit({ walletId: wallet.id, checks: ['positions'] });

      const [created] = await readOpenExecutionsOf(wallet.id);
      expect(created?.side).toBe('LONG');
      expect(created?.stopLossAlgoId).toBeNull();
      expect(created?.takeProfitAlgoId).toBeNull();
    });
  });
});
