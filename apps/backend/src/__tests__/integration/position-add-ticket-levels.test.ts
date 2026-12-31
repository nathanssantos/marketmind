import { USDMClient, type WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

const { waitingRetries } = vi.hoisted(() => ({ waitingRetries: [] as Array<() => void> }));

vi.mock('../../services/protection/protection-retry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/protection/protection-retry')>()),
  scheduleProtectionRetry: (_retriesDone: number, retry: () => void) => {
    waitingRetries.push(retry);
    return {
      cancel: () => {
        const index = waitingRetries.indexOf(retry);
        if (index !== -1) waitingRetries.splice(index, 1);
      },
    };
  },
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', async (importOriginal) => {
  const ignoreEmission = (): void => {};
  const webSocketService = new Proxy({}, {
    get: (_target, property) => (typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined),
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService as stream } from '../../services/binance/binance-futures-user-stream';
import { createProtectionResizeScheduler, executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

const SYMBOL = 'BTCUSDT';
const HELD_QUANTITY = 0.02;
const ADDED_QUANTITY = 0.01;
const FIRST_PART = 0.004;
const QUANTITY_AFTER_THE_FIRST_PART = 0.024;
const QUANTITY_STILL_RESTING = 0.006;
const WHOLE_QUANTITY = 0.03;
const POSITION_STOP_LOSS = 49_000;
const POSITION_TAKE_PROFIT = 52_000;
const TICKET_STOP_LOSS = 49_500;
const TICKET_TAKE_PROFIT = 53_000;
const STOP_LOSS_MOVED_BY_HAND = 49_200;
const LIMIT_PRICE = 49_800;
const TRIGGER_PRICE = 50_200;
const EXCHANGE_TIME = 1_700_000_000_000;

type AddOrderType = 'MARKET' | 'LIMIT' | 'STOP_MARKET';
type ScheduledUpdate = Parameters<typeof stream.scheduleDebouncedSlTpUpdate>;

interface Levels {
  stopLoss?: number;
  takeProfit?: number;
}

const ADD_ORDER_TYPES: AddOrderType[] = ['MARKET', 'LIMIT', 'STOP_MARKET'];

const ADD_PRICE_BY_ORDER_TYPE: Record<AddOrderType, { price?: string; stopPrice?: string }> = {
  MARKET: {},
  LIMIT: { price: String(LIMIT_PRICE) },
  STOP_MARKET: { stopPrice: String(TRIGGER_PRICE) },
};

const POSITION_LEVELS: Levels = { stopLoss: POSITION_STOP_LOSS, takeProfit: POSITION_TAKE_PROFIT };
const TICKET_LEVELS: Levels = { stopLoss: TICKET_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT };

const ordersFor = ({ stopLoss, takeProfit }: Levels, quantity: number) => [
  ...(stopLoss ? [['STOP_MARKET', stopLoss, quantity]] : []),
  ...(takeProfit ? [['TAKE_PROFIT_MARKET', takeProfit, quantity]] : []),
];

const toTicket = ({ stopLoss, takeProfit }: Levels) => ({
  ...(stopLoss ? { stopLoss: String(stopLoss) } : {}),
  ...(takeProfit ? { takeProfit: String(takeProfit) } : {}),
});

describe('an add to an open live futures position with SL/TP from the ticket and the OCO switch on', () => {
  let wallet: Wallet;
  let caller: ReturnType<typeof createAuthenticatedCaller>;
  let scheduledUpdates: ScheduledUpdate[];

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    scheduledUpdates = [];
    waitingRetries.length = 0;
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id,
      walletType: 'live',
      marketType: 'FUTURES',
      apiKey: encryptApiKey('live-api-key'),
      apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation((...update) => {
      scheduledUpdates.push(update);
    });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: new USDMClient(),
    });
  });

  afterEach(() => {
    stream.connections.clear();
    vi.restoreAllMocks();
  });

  const runTheScheduledUpdates = async (): Promise<number> => {
    const submittedBefore = fakeFuturesAccount.algoOrdersSubmitted();
    const updates = scheduledUpdates.splice(0);
    if (updates.length === 0) return 0;
    await new Promise<void>((resolve) => {
      const scheduler = createProtectionResizeScheduler(async (executionId, walletId, symbol, legPrices) => {
        const outcome = await executeDebouncedSlTpUpdate({ ctx: stream, executionId, walletId, symbol, legPrices });
        resolve();
        return outcome;
      });
      updates.forEach((update) => scheduler.schedule(...update));
    });
    return fakeFuturesAccount.algoOrdersSubmitted() - submittedBefore;
  };

  const holdPosition = async (levels: Levels): Promise<string> => {
    const account = new fakeFuturesAccount.Client();
    const quantity = String(HELD_QUANTITY);
    const closing = { symbol: SYMBOL, side: 'SELL' as const, quantity, reduceOnly: 'true' };
    const stop = levels.stopLoss
      ? await account.submitNewAlgoOrder({ ...closing, type: 'STOP_MARKET', triggerPrice: String(levels.stopLoss) })
      : null;
    const target = levels.takeProfit
      ? await account.submitNewAlgoOrder({ ...closing, type: 'TAKE_PROFIT_MARKET', triggerPrice: String(levels.takeProfit) })
      : null;
    fakeFuturesAccount.hold(HELD_QUANTITY, fakeFuturesAccount.MARK_PRICE);

    const positionId = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id: positionId,
      userId: wallet.userId,
      walletId: wallet.id,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: String(fakeFuturesAccount.MARK_PRICE),
      quantity,
      openedAt: new Date(),
      status: 'open',
      entryOrderType: 'MARKET',
      marketType: 'FUTURES',
      leverage: 10,
      ...toTicket(levels),
      stopLossAlgoId: stop && String(stop.algoId),
      stopLossIsAlgo: stop !== null,
      takeProfitAlgoId: target && String(target.algoId),
      takeProfitIsAlgo: target !== null,
    });
    return positionId;
  };

  const accountUpdate = (): FuturesAccountUpdate => ({
    e: 'ACCOUNT_UPDATE',
    E: EXCHANGE_TIME,
    T: EXCHANGE_TIME,
    a: {
      m: 'ORDER',
      B: [],
      P: [{
        s: SYMBOL, pa: String(fakeFuturesAccount.positionQuantity()), ep: String(fakeFuturesAccount.MARK_PRICE),
        bep: String(fakeFuturesAccount.MARK_PRICE), cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH',
      }],
    },
  });

  const triggeredReport = (algoId: string): FuturesAlgoOrderUpdate => ({
    e: 'ALGO_UPDATE',
    E: EXCHANGE_TIME,
    T: EXCHANGE_TIME,
    o: {
      aid: Number(algoId), caid: `client-${algoId}`, at: 'CONDITIONAL', s: SYMBOL, S: 'BUY', o: 'STOP_MARKET', ps: 'BOTH', f: 'GTC',
      q: String(ADDED_QUANTITY), X: 'TRIGGERED', ai: fakeFuturesAccount.lastOrderId(), ap: '0', aq: String(ADDED_QUANTITY),
      tp: String(TRIGGER_PRICE), p: '0', wt: 'CONTRACT_PRICE', R: false, cp: false, pP: false,
    },
  } as FuturesAlgoOrderUpdate);

  const deliverTheMarketFill = async (): Promise<void> => {
    await handleAccountUpdate(stream, wallet.id, accountUpdate());
    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.reportOfTheLastOrder());
  };

  const submitAdd = (orderType: AddOrderType, levels: Levels) =>
    caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: orderType, quantity: String(ADDED_QUANTITY),
      referencePrice: fakeFuturesAccount.MARK_PRICE, protectionMode: 'OCO', ...ADD_PRICE_BY_ORDER_TYPE[orderType], ...toTicket(levels),
    });

  const deliverTheFillOf: Record<AddOrderType, () => Promise<void>> = {
    MARKET: deliverTheMarketFill,
    LIMIT: () => handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(fakeFuturesAccount.lastOrderId(), ADDED_QUANTITY, LIMIT_PRICE)),
    STOP_MARKET: () => handleAlgoOrderUpdate(stream, wallet.id, triggeredReport(fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE))),
  };

  const add = async (orderType: AddOrderType, levels: Levels): Promise<void> => {
    await submitAdd(orderType, levels);
    await deliverTheFillOf[orderType]();
  };

  const readRows = () => getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));

  const expectOnePosition = async (positionId: string, levels: Levels, quantity: number, restingQuantities: number[] = []): Promise<void> => {
    const rows = await readRows();
    const position = rows.find((row) => row.id === positionId);
    const others = rows.filter((row) => row.id !== positionId);
    expect(others.map((row) => [row.status, parseFloat(row.quantity)])).toEqual(restingQuantities.map((resting) => ['pending', resting]));
    expect(position).toMatchObject({ id: positionId, status: 'open' });
    expect(parseFloat(position!.quantity)).toBeCloseTo(quantity, 8);
    expect({
      ...(position!.stopLoss ? { stopLoss: parseFloat(position!.stopLoss) } : {}),
      ...(position!.takeProfit ? { takeProfit: parseFloat(position!.takeProfit) } : {}),
    }).toEqual(levels);
    expect(fakeFuturesAccount.workingProtection()).toEqual(ordersFor(levels, quantity));
    expect([position!.stopLossAlgoId, position!.takeProfitAlgoId].filter(Boolean).sort()).toEqual(fakeFuturesAccount.workingAlgoIds().sort());
  };

  describe.each(ADD_ORDER_TYPES)('a %s add', (orderType) => {
    it('moves the stop and the target of the position to those of the ticket, placed once each for the whole quantity', async () => {
      const positionId = await holdPosition(POSITION_LEVELS);

      await add(orderType, TICKET_LEVELS);

      expect(await runTheScheduledUpdates()).toBe(2);
      await expectOnePosition(positionId, TICKET_LEVELS, WHOLE_QUANTITY);
    });

    it('gives the stop and the target of the ticket to a position that had none', async () => {
      const positionId = await holdPosition({});

      await add(orderType, TICKET_LEVELS);

      expect(await runTheScheduledUpdates()).toBe(2);
      await expectOnePosition(positionId, TICKET_LEVELS, WHOLE_QUANTITY);
    });

    it.each<[string, Levels, Levels]>([
      ['stop', { stopLoss: TICKET_STOP_LOSS }, { stopLoss: TICKET_STOP_LOSS, takeProfit: POSITION_TAKE_PROFIT }],
      ['target', { takeProfit: TICKET_TAKE_PROFIT }, { stopLoss: POSITION_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT }],
    ])('moves only the %s when the ticket has no other level', async (_leg, ticket, expected) => {
      const positionId = await holdPosition(POSITION_LEVELS);

      await add(orderType, ticket);

      expect(await runTheScheduledUpdates()).toBe(2);
      await expectOnePosition(positionId, expected, WHOLE_QUANTITY);
    });

    it('keeps the levels of the position when the ticket has none', async () => {
      const positionId = await holdPosition(POSITION_LEVELS);

      await add(orderType, {});

      expect(await runTheScheduledUpdates()).toBe(2);
      await expectOnePosition(positionId, POSITION_LEVELS, WHOLE_QUANTITY);
    });

    it('keeps the old stop on the row and on the exchange when the exchange refuses the new one', async () => {
      const positionId = await holdPosition(POSITION_LEVELS);
      await add(orderType, TICKET_LEVELS);
      const accept = fakeFuturesAccount.Client.prototype.submitNewAlgoOrder;
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'submitNewAlgoOrder').mockImplementation(async function refuseStops(this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
        if (request.type === 'STOP_MARKET') throw { code: -2021, message: 'Order would immediately trigger.' };
        return accept.call(this, request);
      });

      await runTheScheduledUpdates();

      const [position] = await readRows();
      expect(position!.id).toBe(positionId);
      expect([parseFloat(position!.stopLoss!), parseFloat(position!.takeProfit!)]).toEqual([POSITION_STOP_LOSS, TICKET_TAKE_PROFIT]);
      expect(fakeFuturesAccount.workingProtection()).toEqual([
        ['STOP_MARKET', POSITION_STOP_LOSS, HELD_QUANTITY],
        ['TAKE_PROFIT_MARKET', TICKET_TAKE_PROFIT, WHOLE_QUANTITY],
      ]);
    });
  });

  it('places each level once when the fill of a MARKET add is reported before the exchange answers the submit', async () => {
    const positionId = await holdPosition(POSITION_LEVELS);
    const submit = fakeFuturesAccount.Client.prototype.submitNewOrder;
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'submitNewOrder').mockImplementation(async function reportTheFillFirst(this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
      const answer = await submit.call(this, request);
      await deliverTheMarketFill();
      return answer;
    });

    await submitAdd('MARKET', TICKET_LEVELS);

    expect(await runTheScheduledUpdates()).toBe(2);
    await expectOnePosition(positionId, TICKET_LEVELS, WHOLE_QUANTITY);
  });

  it('leaves the row and the exchange as they were when the exchange rejects a MARKET add', async () => {
    const positionId = await holdPosition(POSITION_LEVELS);
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'submitNewOrder').mockRejectedValue({ code: -2019, message: 'Margin is insufficient.' });

    await expect(submitAdd('MARKET', TICKET_LEVELS)).rejects.toThrow('Margin is insufficient.');

    expect(await runTheScheduledUpdates()).toBe(0);
    await expectOnePosition(positionId, POSITION_LEVELS, HELD_QUANTITY);
  });

  describe('a stop of the ticket that the exchange refuses at the first part of a LIMIT add', () => {
    const moveTheStopByHand = async (positionId: string, stopLoss = STOP_LOSS_MOVED_BY_HAND): Promise<void> => {
      await getTestDatabase().update(tradeExecutions).set({ stopLoss: String(stopLoss) }).where(eq(tradeExecutions.id, positionId));
    };

    const removeTheStopByHand = async (positionId: string): Promise<void> => {
      const position = (await readRows()).find((row) => row.id === positionId);
      await new fakeFuturesAccount.Client().cancelAlgoOrder({ algoId: Number(position!.stopLossAlgoId) });
      await getTestDatabase().update(tradeExecutions).set({ stopLoss: null, stopLossAlgoId: null, stopLossIsAlgo: null }).where(eq(tradeExecutions.id, positionId));
    };

    const createSchedulerThatLasts = () => {
      let runEnded: () => void = () => {};
      const scheduler = createProtectionResizeScheduler(async (executionId, walletId, symbol, legPrices, legs) => {
        const outcome = await executeDebouncedSlTpUpdate({ ctx: stream, executionId, walletId, symbol, legPrices, legs });
        runEnded();
        return outcome;
      });
      const waitForTheRunOf = async (start: () => void): Promise<void> => {
        const ended = new Promise<void>((resolve) => {
          runEnded = resolve;
        });
        start();
        await ended;
        await new Promise((resolve) => setImmediate(resolve));
      };
      return {
        runScheduled: () => waitForTheRunOf(() => scheduledUpdates.splice(0).forEach((update) => scheduler.schedule(...update))),
        retry: () => waitForTheRunOf(() => waitingRetries.shift()!()),
      };
    };

    const addWithARefusedStop = async () => {
      const positionId = await holdPosition(POSITION_LEVELS);
      await submitAdd('LIMIT', TICKET_LEVELS);
      const orderId = fakeFuturesAccount.lastOrderId();
      const scheduler = createSchedulerThatLasts();
      const accept = fakeFuturesAccount.Client.prototype.submitNewAlgoOrder;
      const refusal = vi.spyOn(fakeFuturesAccount.Client.prototype, 'submitNewAlgoOrder').mockImplementation(async function refuseStops(this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
        if (request.type === 'STOP_MARKET') throw { code: -2021, message: 'Order would immediately trigger.' };
        return accept.call(this, request);
      });
      await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE));
      await scheduler.runScheduled();
      refusal.mockRestore();
      const fillTheRest = async (): Promise<void> => {
        await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, ADDED_QUANTITY - FIRST_PART, LIMIT_PRICE));
        await scheduler.runScheduled();
      };
      return { positionId, retry: scheduler.retry, fillTheRest };
    };

    it.each<[string, (positionId: string) => Promise<void>, Levels]>([
      ['the ticket when nobody touched it', async () => {}, TICKET_LEVELS],
      ['the owner when it was moved by hand', moveTheStopByHand, { stopLoss: STOP_LOSS_MOVED_BY_HAND, takeProfit: TICKET_TAKE_PROFIT }],
      ['the owner when it was removed by hand', removeTheStopByHand, { takeProfit: TICKET_TAKE_PROFIT }],
    ])('follows %s, at the retry and at the next part', async (_source, changeByHand, expected) => {
      const retried = await addWithARefusedStop();
      await changeByHand(retried.positionId);

      await retried.retry();
      await expectOnePosition(retried.positionId, expected, QUANTITY_AFTER_THE_FIRST_PART, [QUANTITY_STILL_RESTING]);

      await retried.fillTheRest();
      await expectOnePosition(retried.positionId, expected, WHOLE_QUANTITY);
    });

    it.each<[string, (positionId: string) => Promise<void>, Levels]>([
      ['the ticket when nobody touched it', async () => {}, TICKET_LEVELS],
      ['the owner when it was moved by hand', moveTheStopByHand, { stopLoss: STOP_LOSS_MOVED_BY_HAND, takeProfit: TICKET_TAKE_PROFIT }],
      ['the owner when it was removed by hand', removeTheStopByHand, { takeProfit: TICKET_TAKE_PROFIT }],
    ])('follows %s, when the next part comes before the retry', async (_source, changeByHand, expected) => {
      const { positionId, fillTheRest } = await addWithARefusedStop();
      await changeByHand(positionId);

      await fillTheRest();

      await expectOnePosition(positionId, expected, WHOLE_QUANTITY);
    });

    it.each([
      ['moves', moveTheStopByHand],
      ['removes', removeTheStopByHand],
    ])('does not come back when the owner %s the stop and then puts it back', async (_change, changeByHand) => {
      const { positionId, retry, fillTheRest } = await addWithARefusedStop();
      await changeByHand(positionId);
      await retry();
      await moveTheStopByHand(positionId, POSITION_STOP_LOSS);

      await fillTheRest();

      await expectOnePosition(positionId, { stopLoss: POSITION_STOP_LOSS, takeProfit: TICKET_TAKE_PROFIT }, WHOLE_QUANTITY);
    });
  });

  it('keeps a stop moved by hand between two parts of a LIMIT add', async () => {
    const positionId = await holdPosition(POSITION_LEVELS);
    await submitAdd('LIMIT', TICKET_LEVELS);
    const orderId = fakeFuturesAccount.lastOrderId();
    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE));
    await runTheScheduledUpdates();
    await getTestDatabase().update(tradeExecutions).set({ stopLoss: String(STOP_LOSS_MOVED_BY_HAND) }).where(eq(tradeExecutions.id, positionId));

    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, ADDED_QUANTITY - FIRST_PART, LIMIT_PRICE));

    expect(await runTheScheduledUpdates()).toBe(2);
    await expectOnePosition(positionId, { stopLoss: STOP_LOSS_MOVED_BY_HAND, takeProfit: TICKET_TAKE_PROFIT }, WHOLE_QUANTITY);
  });

  it('does not bring back a stop removed by hand between two parts of a LIMIT add', async () => {
    const positionId = await holdPosition(POSITION_LEVELS);
    await submitAdd('LIMIT', TICKET_LEVELS);
    const orderId = fakeFuturesAccount.lastOrderId();
    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, FIRST_PART, LIMIT_PRICE));
    await runTheScheduledUpdates();
    const position = (await readRows()).find((row) => row.id === positionId);
    await new fakeFuturesAccount.Client().cancelAlgoOrder({ algoId: Number(position!.stopLossAlgoId) });
    await getTestDatabase().update(tradeExecutions).set({ stopLoss: null, stopLossAlgoId: null, stopLossIsAlgo: null }).where(eq(tradeExecutions.id, positionId));

    await handleOrderUpdate(stream, wallet.id, fakeFuturesAccount.fill(orderId, ADDED_QUANTITY - FIRST_PART, LIMIT_PRICE));

    expect(await runTheScheduledUpdates()).toBe(1);
    await expectOnePosition(positionId, { takeProfit: TICKET_TAKE_PROFIT }, WHOLE_QUANTITY);
  });
});
