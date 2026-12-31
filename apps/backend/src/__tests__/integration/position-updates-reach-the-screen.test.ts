import { USDMClient, type WebsocketClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const screen = vi.hoisted(() => ({
  positionUpdates: [] as Array<{ walletId: string; row: Record<string, unknown> }>,
  socket: 'WORKING' as 'WORKING' | 'ABSENT' | 'BROKEN',
}));

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', () => {
  const emitPositionUpdate = (walletId: string, row: Record<string, unknown>): void => {
    if (screen.socket === 'BROKEN') throw new Error('socket closed');
    screen.positionUpdates.push({ walletId, row });
  };
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitPositionUpdate') return emitPositionUpdate;
      return typeof property === 'string' && property.startsWith('emit') ? () => undefined : undefined;
    },
  });
  return { getWebSocketService: () => (screen.socket === 'ABSENT' ? null : webSocketService) };
});

import { binanceFuturesUserStreamService as stream } from '../../services/binance/binance-futures-user-stream';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { handleConditionalOrderReject } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import type { FuturesAlgoOrderUpdate } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const QUANTITY = 0.01;
const FIRST_PART = 0.004;
const LIMIT_PRICE = 49_800;
const TRIGGER_PRICE = 50_500;
const NEW_TRIGGER_PRICE = 50_600;
const NEW_LIMIT_PRICE = 49_700;
const PLACEHOLDER_PRICE = 49_000;

const LEGS = [
  { field: 'stopLoss', idColumn: 'stopLossAlgoId', orderType: 'STOP_MARKET', level: 49_000, newLevel: 48_500 },
  { field: 'takeProfit', idColumn: 'takeProfitAlgoId', orderType: 'TAKE_PROFIT_MARKET', level: 52_000, newLevel: 53_000 },
] as const;

const [STOP, TARGET] = LEGS;

type Leg = (typeof LEGS)[number];

describe('what the screen is told about a live futures trade', () => {
  let wallet: Wallet;
  let caller: ReturnType<typeof createAuthenticatedCaller>;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    screen.socket = 'WORKING';
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => undefined);
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: new USDMClient() });
    screen.positionUpdates.length = 0;
  });

  afterEach(() => {
    stream.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const placeLeg = async ({ orderType, level }: Leg): Promise<string> => {
    const order = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type: orderType, quantity: String(QUANTITY), triggerPrice: String(level), reduceOnly: 'true',
    });
    return String(order.algoId);
  };

  const holdPosition = async (columns: Partial<TradeExecution> = {}): Promise<string> => {
    fakeFuturesAccount.hold(QUANTITY, fakeFuturesAccount.MARK_PRICE);
    const id = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id, userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: String(fakeFuturesAccount.MARK_PRICE),
      quantity: String(QUANTITY), openedAt: new Date(), status: 'open', entryOrderType: 'MARKET', marketType: 'FUTURES', leverage: 10, ...columns,
    });
    return id;
  };

  const holdProtectedPosition = async (): Promise<string> => holdPosition({
    stopLoss: String(STOP.level), stopLossAlgoId: await placeLeg(STOP), stopLossIsAlgo: true,
    takeProfit: String(TARGET.level), takeProfitAlgoId: await placeLeg(TARGET), takeProfitIsAlgo: true,
  });

  const rowsWith = (status: string): Promise<TradeExecution[]> =>
    getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, status)));

  const readRow = async (id: string): Promise<TradeExecution> => {
    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
    if (!row) throw new Error(`Execution ${id} not found`);
    return row;
  };

  const restProtectedEntry = async (): Promise<string> => {
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'LIMIT', quantity: String(QUANTITY), price: String(LIMIT_PRICE),
      referencePrice: fakeFuturesAccount.MARK_PRICE, stopLoss: String(STOP.level), takeProfit: String(TARGET.level),
    });
    const [pending] = await rowsWith('pending');
    screen.positionUpdates.length = 0;
    return pending!.id;
  };

  const restConditionalEntry = async (): Promise<{ id: string; orderId: string }> => {
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'STOP_MARKET', quantity: String(QUANTITY), stopPrice: String(TRIGGER_PRICE),
      referencePrice: fakeFuturesAccount.MARK_PRICE,
    });
    const [pending] = await rowsWith('pending');
    screen.positionUpdates.length = 0;
    return { id: pending!.id, orderId: pending!.entryOrderId! };
  };

  const storedStatusOfOrder = async (orderId: string): Promise<string | undefined> => {
    const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
    return order?.status;
  };

  const updatesOf = (id: string) => screen.positionUpdates.filter(({ row }) => row['id'] === id);

  const expectTheScreenToHoldTheStoredRow = async (id: string): Promise<TradeExecution> => {
    const row = await readRow(id);
    expect(updatesOf(id).at(-1)).toEqual({ walletId: wallet.id, row });
    return row;
  };

  describe.each(LEGS)('when its $field changes by hand', (leg) => {
    const move = (id: string) => caller.trading.updateTradeExecutionSLTP({ id, [leg.field]: leg.newLevel });
    const remove = (id: string) => caller.trading.cancelIndividualProtectionOrder({ executionIds: [id], type: leg.field });

    it('is the stored row with the new price and order after a move', async () => {
      const id = await holdProtectedPosition();

      await move(id);

      const row = await expectTheScreenToHoldTheStoredRow(id);
      expect(parseFloat(row[leg.field] ?? '0')).toBe(leg.newLevel);
      expect(fakeFuturesAccount.workingAlgoIds()).toContain(row[leg.idColumn]);
      expect(updatesOf(id)).toHaveLength(1);
    });

    it('is the stored row with the new price after a move on a resting entry', async () => {
      const id = await restProtectedEntry();

      await move(id);

      const row = await expectTheScreenToHoldTheStoredRow(id);
      expect(row.status).toBe('pending');
      expect(parseFloat(row[leg.field] ?? '0')).toBe(leg.newLevel);
    });

    it('is the stored row without it after a removal', async () => {
      const id = await holdProtectedPosition();

      await remove(id);

      expect(await expectTheScreenToHoldTheStoredRow(id)).toMatchObject({ status: 'open', [leg.field]: null, [leg.idColumn]: null });
      expect(updatesOf(id)).toHaveLength(1);
    });

    it('is the stored row without it after a removal on a resting entry', async () => {
      const id = await restProtectedEntry();

      await remove(id);

      expect(await expectTheScreenToHoldTheStoredRow(id)).toMatchObject({ status: 'pending', [leg.field]: null });
    });

    it.each(['ABSENT', 'BROKEN'] as const)('does not decide whether the change is saved: socket %s', async (socket) => {
      const id = await holdProtectedPosition();
      screen.socket = socket;

      await expect(move(id)).resolves.toMatchObject({ success: true });
      expect(parseFloat((await readRow(id))[leg.field] ?? '0')).toBe(leg.newLevel);

      expect((await remove(id)).results).toEqual([{ executionId: id, success: true }]);
      expect((await readRow(id))[leg.field]).toBeNull();
    });
  });

  const algoReport = (algoId: string, status: FuturesAlgoOrderUpdate['o']['X']): FuturesAlgoOrderUpdate => ({
    e: 'ALGO_UPDATE', E: 1, T: 1,
    o: {
      aid: Number(algoId), caid: 'client-id', at: 'CONDITIONAL', s: SYMBOL, S: 'SELL', o: 'STOP_MARKET', ps: 'BOTH', f: 'GTC', q: String(QUANTITY), X: status,
      ai: '', ap: '0', aq: '0', tp: String(STOP.level), p: '0', wt: 'MARK_PRICE', R: true, cp: false, pP: true,
    },
  });

  describe('when the row changes while an exchange report is being handled', () => {
    const changeRow = (id: string, changes: Partial<TradeExecution>) =>
      getTestDatabase().update(tradeExecutions).set(changes).where(eq(tradeExecutions.id, id));

    it('is the stored row after an add is merged into the position', async () => {
      const id = await holdProtectedPosition();
      fakeFuturesAccount.planPositionReads({ beforeTheAnswer: async () => { await changeRow(id, { stopLoss: String(STOP.newLevel) }); } });

      await stream.mergeIntoExistingPosition({
        walletId: wallet.id,
        symbol: SYMBOL,
        executionId: id,
        addedQuantity: QUANTITY,
        addedPrice: fakeFuturesAccount.MARK_PRICE,
      });

      const row = await expectTheScreenToHoldTheStoredRow(id);
      expect(parseFloat(row.stopLoss ?? '0')).toBe(STOP.newLevel);
    });

    it('is the stored row after a stop triggers', async () => {
      const id = await holdProtectedPosition();
      const { stopLossAlgoId } = await readRow(id);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const cancel = fakeFuturesAccount.Client.prototype.cancelAlgoOrder;
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelAlgoOrder').mockImplementation(async (request) => {
        await changeRow(id, { takeProfit: null, takeProfitAlgoId: null });
        return cancel(request);
      });

      await handleAlgoOrderUpdate(stream, wallet.id, algoReport(stopLossAlgoId!, 'TRIGGERED'));

      expect(await expectTheScreenToHoldTheStoredRow(id)).toMatchObject({ exitReason: 'STOP_LOSS', stopLossAlgoId: null, takeProfitAlgoId: null });
    });
  });

  describe('when an entry fills in parts', () => {
    const fillFirstPart = async (): Promise<void> =>
      handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(fakeFuturesAccount.lastOrderId(), FIRST_PART, LIMIT_PRICE));

    it('is the stored row with what still rests when the part opens a position', async () => {
      const id = await restProtectedEntry();

      await fillFirstPart();

      expect(parseFloat((await expectTheScreenToHoldTheStoredRow(id)).quantity)).toBe(QUANTITY - FIRST_PART);
      const [opened] = await rowsWith('open');
      await expectTheScreenToHoldTheStoredRow(opened!.id);
    });

    it('is the stored row with what still rests when the part joins the open position', async () => {
      const positionId = await holdPosition();
      const id = await restProtectedEntry();

      await fillFirstPart();

      expect(parseFloat((await expectTheScreenToHoldTheStoredRow(id)).quantity)).toBe(QUANTITY - FIRST_PART);
      expect(parseFloat((await expectTheScreenToHoldTheStoredRow(positionId)).quantity)).toBe(QUANTITY + FIRST_PART);
    });
  });

  describe('when an entry ends on the exchange', () => {
    it.each(['CANCELED', 'EXPIRED'] as const)('is the cancelled trade, and its limit order is stored as %s', async (status) => {
      const id = await restProtectedEntry();
      const orderId = fakeFuturesAccount.lastOrderId();

      await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.end(orderId, status));

      expect(await expectTheScreenToHoldTheStoredRow(id)).toMatchObject({ status: 'cancelled' });
      expect(await storedStatusOfOrder(orderId)).toBe(status);
    });

    it.each(['CANCELED', 'EXPIRED', 'REJECTED'] as const)('is the cancelled trade, and its conditional order is stored as %s', async (status) => {
      const { id, orderId } = await restConditionalEntry();

      await handleAlgoOrderUpdate(stream, wallet.id, algoReport(orderId, status));

      expect(await expectTheScreenToHoldTheStoredRow(id)).toMatchObject({ status: 'cancelled' });
      expect(screen.positionUpdates.map(({ row }) => row['id'])).toEqual([id]);
      expect(await storedStatusOfOrder(orderId)).toBe(status);
    });

    it('is the cancelled trade when the exchange refuses its conditional order at the trigger price', async () => {
      const { id, orderId } = await restConditionalEntry();

      await handleConditionalOrderReject(stream, wallet.id, {
        e: 'CONDITIONAL_ORDER_TRIGGER_REJECT', E: 1, T: 1, or: { s: SYMBOL, i: Number(orderId), r: 'Margin is insufficient.' },
      });

      expect(await expectTheScreenToHoldTheStoredRow(id)).toMatchObject({ status: 'cancelled' });
      expect(await storedStatusOfOrder(orderId)).toBe('REJECTED');
    });

    it.each(['during', 'after'] as const)('keeps a conditional entry that was moved when the end of its old order is reported %s the move', async (moment) => {
      const { id, orderId } = await restConditionalEntry();
      const endOfTheOldOrder = () => handleAlgoOrderUpdate(stream, wallet.id, algoReport(orderId, 'CANCELED'));
      let reported: Promise<void> | undefined;
      if (moment === 'during') fakeFuturesAccount.beforeEachAlgoSubmission(async () => { reported = endOfTheOldOrder(); });

      const { newOrderId } = await caller.trading.updatePendingEntry({ id, newPrice: NEW_TRIGGER_PRICE });
      await (reported ?? endOfTheOldOrder());

      expect(await readRow(id)).toMatchObject({ status: 'pending', entryOrderId: newOrderId });
      expect(updatesOf(id).filter(({ row }) => row['status'] !== 'pending')).toEqual([]);
      expect(await storedStatusOfOrder(orderId)).toBe('CANCELED');
      expect(await storedStatusOfOrder(newOrderId!)).toBe('NEW');
    });
  });

  describe('when an entry is created by hand', () => {
    const create = (order: { type: 'LIMIT' | 'MARKET' | 'STOP_MARKET'; price?: string; stopPrice?: string }) =>
      caller.trading.createOrder({
        walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', quantity: String(QUANTITY), referencePrice: fakeFuturesAccount.MARK_PRICE, ...order,
      });

    it.each([
      { type: 'LIMIT', price: String(LIMIT_PRICE) },
      { type: 'STOP_MARKET', stopPrice: String(TRIGGER_PRICE) },
    ] as const)('is the stored row of a resting $type entry', async (order) => {
      await create(order);

      const [pending] = await rowsWith('pending');
      await expectTheScreenToHoldTheStoredRow(pending!.id);
    });

    it('is the stored row of a market entry, with the fee read after it', async () => {
      await create({ type: 'MARKET' });

      const [open] = await rowsWith('open');
      const row = await expectTheScreenToHoldTheStoredRow(open!.id);
      expect(parseFloat(row.entryFee ?? '0')).toBe(QUANTITY * fakeFuturesAccount.COMMISSION_PER_UNIT);
    });
  });

  describe('when a resting entry is moved', () => {
    it('is the stored row with the new limit order', async () => {
      const id = await restProtectedEntry();

      const { newOrderId } = await caller.trading.updatePendingEntry({ id, newPrice: NEW_LIMIT_PRICE });

      expect(await expectTheScreenToHoldTheStoredRow(id)).toMatchObject({ status: 'pending', entryOrderId: newOrderId });
    });

    it('is the stored row with the new conditional order', async () => {
      const { id } = await restConditionalEntry();

      const { newOrderId } = await caller.trading.updatePendingEntry({ id, newPrice: NEW_TRIGGER_PRICE });

      expect(await expectTheScreenToHoldTheStoredRow(id)).toMatchObject({ status: 'pending', entryOrderId: newOrderId });
    });
  });

  describe('when the exchange corrects what is stored', () => {
    it('is the stored row after the size is read from the exchange', async () => {
      const id = await holdPosition({ quantity: String(FIRST_PART) });

      await stream.syncPositionFromExchange(wallet.id, SYMBOL, id, 'test');

      expect(parseFloat((await expectTheScreenToHoldTheStoredRow(id)).quantity)).toBe(QUANTITY);
    });

    it('is the stored row after the fill report corrects the entry price', async () => {
      await caller.trading.createOrder({
        walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'MARKET', quantity: String(QUANTITY), referencePrice: fakeFuturesAccount.MARK_PRICE,
      });
      const [open] = await rowsWith('open');
      await getTestDatabase().update(tradeExecutions).set({ entryPrice: String(PLACEHOLDER_PRICE) }).where(eq(tradeExecutions.id, open!.id));
      screen.positionUpdates.length = 0;

      await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.reportOfTheLastOrder());

      expect(parseFloat((await expectTheScreenToHoldTheStoredRow(open!.id)).entryPrice)).toBe(fakeFuturesAccount.MARK_PRICE);
    });

    it('is the stored row of an unknown position after it is adopted', async () => {
      fakeFuturesAccount.hold(QUANTITY, fakeFuturesAccount.MARK_PRICE);

      await positionSyncService.syncWallet(wallet);

      const [adopted] = await rowsWith('open');
      await expectTheScreenToHoldTheStoredRow(adopted!.id);
    });
  });

  describe('when a position is reversed', () => {
    const CLOSED_BY_THE_STREAM = { status: 'closed', closedAt: new Date() };
    const reverse = () => caller.futuresTrading.reversePosition({ walletId: wallet.id, symbol: SYMBOL });
    const letTheStreamCloseTheOldSide = (id: string): void => fakeFuturesAccount.planMarketOrders({
      beforeTheAnswer: async () => { await getTestDatabase().update(tradeExecutions).set(CLOSED_BY_THE_STREAM).where(eq(tradeExecutions.id, id)); },
    });

    const reverseHeldPosition = async () => {
      letTheStreamCloseTheOldSide(await holdPosition());
      const answer = await reverse();
      const [newSide, ...others] = await rowsWith('open');
      expect(others).toEqual([]);
      return { answer, newSide: newSide! };
    };

    it('is the stored row of the new side, and the answer already carries it', async () => {
      const { answer, newSide } = await reverseHeldPosition();

      expect(await expectTheScreenToHoldTheStoredRow(newSide.id)).toMatchObject({ side: 'SHORT', leverage: 10 });
      expect(parseFloat(newSide.quantity)).toBe(QUANTITY);
      expect(answer.openExecutions).toEqual([newSide]);
    });

    it('counts the new side once when its fill is reported after it was adopted', async () => {
      const { newSide } = await reverseHeldPosition();

      await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.reportOfTheLastOrder());

      const row = await expectTheScreenToHoldTheStoredRow(newSide.id);
      expect(parseFloat(row.quantity)).toBe(QUANTITY);
      expect(await rowsWith('open')).toHaveLength(1);
    });

    it('adopts the new side once when position sync runs at the same time', async () => {
      fakeFuturesAccount.hold(-QUANTITY, fakeFuturesAccount.MARK_PRICE);

      await Promise.all([
        positionSyncService.syncWallet(wallet),
        positionSyncService.adoptPositionOf({ wallet, symbol: SYMBOL }),
        positionSyncService.syncWallet(wallet),
        positionSyncService.adoptPositionOf({ wallet, symbol: SYMBOL }),
      ]);

      expect(await rowsWith('open')).toHaveLength(1);
    });

    it('leaves the new side to position sync while the old side is still stored as open', async () => {
      const id = await holdPosition();

      await expect(reverse()).resolves.toMatchObject({ success: true, newSide: 'SHORT' });

      expect((await rowsWith('open')).map((row) => row.id)).toEqual([id]);
    });

    it('still answers when the position cannot be read after it', async () => {
      const id = await holdPosition();
      letTheStreamCloseTheOldSide(id);
      vi.spyOn(positionSyncService, 'adoptPositionOf').mockImplementation(async (request) => {
        vi.mocked(positionSyncService.adoptPositionOf).mockRestore();
        fakeFuturesAccount.planPositionReads({ refusal: new Error('Position not readable') });
        return positionSyncService.adoptPositionOf(request);
      });

      await expect(reverse()).resolves.toMatchObject({ success: true, newSide: 'SHORT', openExecutions: [] });
    });
  });
});
