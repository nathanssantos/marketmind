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

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', () => {
  const webSocketService = new Proxy({}, {
    get: (_target, property) => (typeof property === 'string' && property.startsWith('emit') ? () => undefined : undefined),
  });
  return { getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService as stream } from '../../services/binance/binance-futures-user-stream';
import { ENTRY_JOINED_THE_POSITION, LEG_KEEPS_MOVING } from '../../services/trading/remove-protection-leg';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const SYMBOL = 'BTCUSDT';
const LIMIT_PRICE = 49_800;
const MOVED_PRICE = 49_700;
const STOP_LOSS = 49_000;
const TAKE_PROFIT = 52_000;
const QUANTITY = 0.01;
const RESIZED_QUANTITY = 0.02;
const FIRST_PART = 0.004;
const EXCHANGE_REFUSAL = { code: -4120, message: 'Order type not supported for this endpoint.' };

const STOP = ['STOP_MARKET', STOP_LOSS, QUANTITY] as const;
const TARGET = ['TAKE_PROFIT_MARKET', TAKE_PROFIT, QUANTITY] as const;

const LEGS = [
  { type: 'stopLoss', idColumn: 'stopLossAlgoId', orderType: 'STOP_MARKET', level: STOP_LOSS, kept: TARGET },
  { type: 'takeProfit', idColumn: 'takeProfitAlgoId', orderType: 'TAKE_PROFIT_MARKET', level: TAKE_PROFIT, kept: STOP },
] as const;

type Leg = (typeof LEGS)[number];

const account = fakeFuturesAccount.Client.prototype;

const createGate = (): { reached: Promise<void>; hold: () => Promise<void>; open: () => void } => {
  let reach: () => void = () => undefined;
  let open: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { reached, open, hold: () => { reach(); return opened; } };
};

describe('the X on a stop or target of a live futures trade', () => {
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
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation(() => undefined);
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: new USDMClient() });
  });

  afterEach(() => {
    stream.stop();
    vi.restoreAllMocks();
  });

  const placeLeg = async ({ orderType, level }: Pick<Leg, 'orderType' | 'level'>, quantity: number): Promise<string> => {
    const order = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type: orderType, quantity: String(quantity), triggerPrice: String(level), reduceOnly: 'true',
    });
    return String(order.algoId);
  };

  const holdProtectedPosition = async (): Promise<string> => {
    fakeFuturesAccount.hold(QUANTITY, fakeFuturesAccount.MARK_PRICE);
    const id = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id, userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: String(fakeFuturesAccount.MARK_PRICE),
      quantity: String(QUANTITY), openedAt: new Date(), status: 'open', entryOrderType: 'MARKET', marketType: 'FUTURES', leverage: 10,
      stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT),
      stopLossAlgoId: await placeLeg(LEGS[0], QUANTITY), stopLossIsAlgo: true,
      takeProfitAlgoId: await placeLeg(LEGS[1], QUANTITY), takeProfitIsAlgo: true,
    });
    return id;
  };

  const restProtectedEntry = async (): Promise<{ id: string; orderId: string }> => {
    await caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'LIMIT', quantity: String(QUANTITY), price: String(LIMIT_PRICE),
      referencePrice: fakeFuturesAccount.MARK_PRICE, stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT),
    });
    const [pending] = await rowsWith('pending');
    return { id: pending!.id, orderId: fakeFuturesAccount.lastOrderId() };
  };

  const rowsWith = (status: string): Promise<TradeExecution[]> =>
    getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, status)));

  const readRow = async (id: string): Promise<TradeExecution> => {
    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
    return row!;
  };

  const remove = async (executionId: string, { type }: Pick<Leg, 'type'>) =>
    (await caller.trading.cancelIndividualProtectionOrder({ executionIds: [executionId], type })).results;

  const fill = (orderId: string, quantity: number, price = LIMIT_PRICE): Promise<void> =>
    handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, quantity, price));

  const resizeDuringEachCancel = (executionId: string, leg: Leg, times: number): void => {
    const cancel = account.cancelAlgoOrder;
    let left = times;
    vi.spyOn(account, 'cancelAlgoOrder').mockImplementation(async (request) => {
      const isLinkedNow = (await readRow(executionId))[leg.idColumn] === String(request.algoId);
      if (isLinkedNow && left > 0) {
        left -= 1;
        await getTestDatabase().update(tradeExecutions).set({ [leg.idColumn]: await placeLeg(leg, RESIZED_QUANTITY) }).where(eq(tradeExecutions.id, executionId));
      }
      return cancel(request);
    });
  };

  describe.each(LEGS)('on the $type of an open position', (leg) => {
    it('keeps the link and gives the reason when the exchange refuses the cancel', async () => {
      const id = await holdProtectedPosition();
      const before = await readRow(id);
      vi.spyOn(account, 'cancelAlgoOrder').mockRejectedValue(EXCHANGE_REFUSAL);

      const [result] = await remove(id, leg);

      expect(result).toMatchObject({ executionId: id, success: false });
      expect(result?.error).toContain(EXCHANGE_REFUSAL.message);
      expect(fakeFuturesAccount.workingProtection()).toEqual([STOP, TARGET]);
      expect(await readRow(id)).toEqual(before);
    });

    it('clears the leg when its order had already ended', async () => {
      const id = await holdProtectedPosition();
      await account.cancelAlgoOrder({ algoId: Number((await readRow(id))[leg.idColumn]) });

      expect(await remove(id, leg)).toEqual([{ executionId: id, success: true }]);

      expect(await readRow(id)).toMatchObject({ [leg.type]: null, [leg.idColumn]: null });
      expect(fakeFuturesAccount.workingProtection()).toEqual([leg.kept]);
    });

    it('also cancels the order a resize linked while the first cancel was on its way', async () => {
      const id = await holdProtectedPosition();
      resizeDuringEachCancel(id, leg, 1);

      expect(await remove(id, leg)).toEqual([{ executionId: id, success: true }]);

      expect(await readRow(id)).toMatchObject({ [leg.type]: null, [leg.idColumn]: null });
      expect(fakeFuturesAccount.workingProtection()).toEqual([leg.kept]);
    });

    it('refuses and leaves the live order linked when the link moves at every try', async () => {
      const id = await holdProtectedPosition();
      resizeDuringEachCancel(id, leg, Infinity);

      expect(await remove(id, leg)).toEqual([{ executionId: id, success: false, error: LEG_KEEPS_MOVING }]);

      const row = await readRow(id);
      expect(parseFloat(row[leg.type]!)).toBe(leg.level);
      expect(fakeFuturesAccount.workingAlgoIds()).toContain(row[leg.idColumn]);
      expect(fakeFuturesAccount.workingProtection()).toHaveLength(LEGS.length);
    });
  });

  describe.each(LEGS)('on the $type of a resting entry', (leg) => {
    it('makes the fill place only the other leg', async () => {
      const { id, orderId } = await restProtectedEntry();

      expect(await remove(id, leg)).toEqual([{ executionId: id, success: true }]);
      await fill(orderId, QUANTITY);

      expect(await readRow(id)).toMatchObject({ status: 'open', [leg.type]: null, [leg.idColumn]: null });
      expect(fakeFuturesAccount.workingProtection()).toEqual([leg.kept]);
    });

    it('stays removed when the entry is moved before it fills', async () => {
      const { id } = await restProtectedEntry();

      await remove(id, leg);
      await caller.trading.updatePendingEntry({ id, newPrice: MOVED_PRICE });
      await fill(fakeFuturesAccount.lastOrderId(), QUANTITY, MOVED_PRICE);

      expect(fakeFuturesAccount.workingProtection()).toEqual([leg.kept]);
      const [ticket] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, fakeFuturesAccount.lastOrderId()));
      expect(ticket?.[`${leg.type}Intent`]).toBeNull();
    });

    it('cancels the order the fill places at that moment', async () => {
      const { id, orderId } = await restProtectedEntry();
      const gate = createGate();
      fakeFuturesAccount.beforeEachAlgoSubmission(gate.hold);

      const filling = fill(orderId, QUANTITY);
      await gate.reached;
      const removing = remove(id, leg);
      gate.open();
      await filling;

      expect(await removing).toEqual([{ executionId: id, success: true }]);
      expect(await readRow(id)).toMatchObject({ status: 'open', [leg.type]: null, [leg.idColumn]: null });
      expect(fakeFuturesAccount.workingProtection()).toEqual([leg.kept]);
    });

    it('cancels the order of the fill when the level left the row before the order was linked', async () => {
      const { id, orderId } = await restProtectedEntry();
      const gate = createGate();
      fakeFuturesAccount.beforeEachAlgoSubmission(gate.hold);

      const filling = fill(orderId, QUANTITY);
      await gate.reached;
      await getTestDatabase().update(tradeExecutions).set({ [leg.type]: null }).where(eq(tradeExecutions.id, id));
      gate.open();
      await filling;

      expect(await readRow(id)).toMatchObject({ [leg.type]: null, [leg.idColumn]: null });
      expect(fakeFuturesAccount.workingProtection()).toEqual([leg.kept]);
    });

    it('keeps the order of the part already filled and does not bring the level back with the rest', async () => {
      const { id, orderId } = await restProtectedEntry();
      await fill(orderId, FIRST_PART);
      const protectionOfThePart = fakeFuturesAccount.workingProtection();

      expect(await remove(id, leg)).toEqual([{ executionId: id, success: true }]);
      expect((await readRow(id))[leg.type]).toBeNull();
      await fill(orderId, QUANTITY - FIRST_PART);

      const [position, ...others] = await rowsWith('open');
      expect(others).toHaveLength(0);
      expect(parseFloat(position![leg.type]!)).toBe(leg.level);
      expect(fakeFuturesAccount.workingProtection()).toEqual(protectionOfThePart);
    });

    it('removes it from the position and from what rests when it follows the part on both rows', async () => {
      const { id, orderId } = await restProtectedEntry();
      await fill(orderId, FIRST_PART);
      const [part] = await rowsWith('open');

      await remove(part!.id, leg);
      await remove(id, leg);
      await fill(orderId, QUANTITY - FIRST_PART);

      const [position] = await rowsWith('open');
      expect(position).toMatchObject({ [leg.type]: null, [leg.idColumn]: null });
      expect(fakeFuturesAccount.workingProtection().map(([type]) => type)).toEqual([leg.kept[0]]);
    });

    it('is cancelled too on a part that opens at that moment', async () => {
      const { id, orderId } = await restProtectedEntry();
      const gate = createGate();
      const withPyramidLock = stream.withPyramidLock.bind(stream);
      const lock = vi.spyOn(stream, 'withPyramidLock').mockImplementationOnce(async (walletId, symbol, work) => {
        await gate.hold();
        return withPyramidLock(walletId, symbol, work);
      });

      const removing = remove(id, leg);
      const outcome = await Promise.race([gate.reached.then(() => 'WAITING'), removing.then(() => 'ANSWERED')]);
      expect(outcome).toBe('WAITING');
      await fill(orderId, FIRST_PART);
      gate.open();

      expect(await removing).toEqual([{ executionId: id, success: true }]);
      expect(lock).toHaveBeenCalled();
      const [part] = await rowsWith('open');
      expect(part).toMatchObject({ [leg.type]: null, [leg.idColumn]: null });
      expect((await readRow(id))[leg.type]).toBeNull();
      expect(fakeFuturesAccount.workingProtection().map(([type]) => type)).toEqual([leg.kept[0]]);
    });

    it('says it was not removed when the entry joined the open position meanwhile', async () => {
      const { id } = await restProtectedEntry();
      vi.spyOn(stream, 'withPyramidLock').mockImplementationOnce(async (_walletId, _symbol, work) => {
        await getTestDatabase().delete(tradeExecutions).where(eq(tradeExecutions.id, id));
        return work();
      });

      expect(await remove(id, leg)).toEqual([{ executionId: id, success: false, error: ENTRY_JOINED_THE_POSITION }]);
    });
  });
});
