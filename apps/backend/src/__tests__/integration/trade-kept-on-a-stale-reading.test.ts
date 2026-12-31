import { USDMClient, type WebsocketClient } from 'binance';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { logger } from '../../logging/logger';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate } from '../../services/user-stream/types';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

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
import { binancePriceStreamService, type PriceUpdate } from '../../services/binance/binance-price-stream';
import { positionMonitorService } from '../../services/position-monitor';
import { PositionSyncService } from '../../services/position-sync/position-sync';
import { runStartupAudit } from '../../services/startup-audit';
import { generateFuturesClientOrderId } from '../../services/trading/submit-outcome-recovery';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';

const SYMBOL = 'BTCUSDT';
const QUANTITY = 0.01;
const OTHER_QUANTITY = 0.02;
const PART_LEFT = 0.004;
const STOP_PRICE = 49_000;
const PRICE_BELOW_THE_STOP = 48_900;
const OTHER_STOP_PRICE = 48_000;
const ADD_PRICE = 48_500;
const EXCHANGE_TIME = 1_700_000_000_000;
const ONE_HOUR_MS = 3_600_000;
const FILL_CHECK_DELAY_MS = 10_000;
const AFTER_THE_GRACE = { timeout: 8000, interval: 20 };
const EXCHANGE_DOWN = new Error('Network timeout');
const HAND_PLACED = 'web_by_hand';

type TradeValues = typeof tradeExecutions.$inferInsert;

const priceStream = binancePriceStreamService as unknown as {
  lastPositionCheck: Map<string, number>;
  processPriceUpdate: (update: PriceUpdate) => Promise<void>;
};

const anHourAgo = (): Date => new Date(Date.now() - ONE_HOUR_MS);
const now = (): Date => new Date();

const stopReport = (algoId: string, status: 'TRIGGERED' | 'CANCELED'): FuturesAlgoOrderUpdate => ({
  e: 'ALGO_UPDATE',
  E: EXCHANGE_TIME,
  T: EXCHANGE_TIME,
  o: {
    aid: Number(algoId), caid: 'client-protection-algo', at: 'CONDITIONAL', s: SYMBOL, S: 'SELL', o: 'STOP_MARKET', ps: 'BOTH', f: 'GTC',
    q: String(QUANTITY), X: status, ai: '', ap: '0', aq: '0', tp: String(STOP_PRICE), p: '0', wt: 'CONTRACT_PRICE', R: true, cp: false, pP: false,
  },
});

describe('a live trade seen through a reading that is no longer true', () => {
  let wallet: Wallet;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  const createLiveWallet = async (): Promise<Wallet> => {
    const { user } = await createAuthenticatedUser();
    return createTestWallet({
      userId: user.id,
      walletType: 'live',
      marketType: 'FUTURES',
      apiKey: encryptApiKey('live-api-key'),
      apiSecret: encryptApiKey('live-api-secret'),
    });
  };

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    binancePriceStreamService.invalidateExecutionCache();
    wallet = await createLiveWallet();
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: new USDMClient(),
    });
  });

  afterEach(() => {
    stream.connections.clear();
    stream.shutdown();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const placeStop = async (quantity = QUANTITY, price = STOP_PRICE): Promise<string> => {
    const { algoId } = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', quantity: String(quantity), triggerPrice: String(price), reduceOnly: 'true',
    });
    return String(algoId);
  };

  const tradeValues = (values: Partial<TradeValues> = {}): TradeValues => ({
    id: generateEntityId(),
    userId: wallet.userId,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: String(fakeFuturesAccount.MARK_PRICE),
    quantity: String(QUANTITY),
    status: 'open',
    openedAt: anHourAgo(),
    marketType: 'FUTURES',
    leverage: 10,
    ...values,
  });

  const store = async (values: Partial<TradeValues> = {}): Promise<TradeExecution> => {
    const [trade] = await getTestDatabase().insert(tradeExecutions).values(tradeValues(values)).returning();
    return trade!;
  };

  const storeWithStop = async (values: Partial<TradeValues> = {}): Promise<TradeExecution> =>
    store({ stopLoss: String(STOP_PRICE), stopLossAlgoId: await placeStop(), stopLossIsAlgo: true, ...values });

  const change = async (id: string, values: Partial<TradeValues>): Promise<void> => {
    await getTestDatabase().update(tradeExecutions).set(values).where(eq(tradeExecutions.id, id));
  };

  const rowOf = async (id: string): Promise<TradeExecution> => {
    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
    return row!;
  };

  const expectOpenWithItsStop = async (id: string, stopId: string): Promise<void> => {
    expect(await rowOf(id)).toMatchObject({ status: 'open', stopLossAlgoId: stopId });
    expect(fakeFuturesAccount.workingAlgoIds()).toContain(stopId);
  };

  const PASSES: Array<[string, () => Promise<unknown>]> = [
    ['position sync', () => new PositionSyncService().syncWallet(wallet)],
    ['the audit', () => runStartupAudit({ walletId: wallet.id, checks: ['positions'] })],
  ];

  describe.each(PASSES)('by %s', (_name, runPass) => {
    const openAnEntryBetweenTheTwoReadings = async (openedAt: () => Date): Promise<{ id: string; stopId: string }> => {
      const stopId = await placeStop();
      const id = generateEntityId();
      let pass: Promise<unknown> = Promise.resolve();
      await getTestDatabase().transaction(async (tx) => {
        await tx.execute(sql`LOCK TABLE ${tradeExecutions} IN ACCESS EXCLUSIVE MODE`);
        pass = runPass();
        await vi.waitFor(() => expect(fakeFuturesAccount.positionReads()).toBe(1));
        fakeFuturesAccount.hold(QUANTITY, fakeFuturesAccount.MARK_PRICE);
        await tx.insert(tradeExecutions).values(tradeValues({ id, openedAt: openedAt(), stopLoss: String(STOP_PRICE), stopLossAlgoId: stopId, stopLossIsAlgo: true }));
      });
      await pass;
      return { id, stopId };
    };

    it('keeps an entry that opened after the exchange was read and before its row was', async () => {
      fakeFuturesAccount.planPositionReads({ answersFlat: true });

      const { id, stopId } = await openAnEntryBetweenTheTwoReadings(anHourAgo);

      await expectOpenWithItsStop(id, stopId);
    });

    it('keeps an entry opened during the pass while the exchange still answers with no position', async () => {
      fakeFuturesAccount.planPositionReads({ answersFlat: true }, { answersFlat: true }, { answersFlat: true });

      const { id, stopId } = await openAnEntryBetweenTheTwoReadings(now);

      await expectOpenWithItsStop(id, stopId);
    });

    it('keeps an entry whose position cannot be read a second time', async () => {
      const { id, stopLossAlgoId } = await storeWithStop();
      fakeFuturesAccount.hold(QUANTITY, fakeFuturesAccount.MARK_PRICE);
      fakeFuturesAccount.planPositionReads({ answersFlat: true }, { refusal: EXCHANGE_DOWN });

      await runPass();

      await expectOpenWithItsStop(id, stopLossAlgoId!);
    });

    it('keeps an entry whose size changed while the position was read a second time', async () => {
      const { id, stopLossAlgoId } = await storeWithStop();
      fakeFuturesAccount.planPositionReads({}, { beforeTheAnswer: () => change(id, { quantity: String(OTHER_QUANTITY) }) });

      await runPass();

      expect(fakeFuturesAccount.positionReads()).toBe(2);
      await expectOpenWithItsStop(id, stopLossAlgoId!);
    });

    it('closes an entry that is gone from the exchange', async () => {
      const { id } = await storeWithStop();

      await runPass();

      expect(await rowOf(id)).toMatchObject({ status: 'closed', stopLossAlgoId: null });
    });
  });

  it('is closed by position sync before the stop its row holds at that moment is cancelled', async () => {
    const { id, stopLossAlgoId } = await storeWithStop();
    const statusAtTheCancel: string[] = [];
    fakeFuturesAccount.planPositionReads({}, {
      beforeTheAnswer: async () => {
        await new fakeFuturesAccount.Client().cancelAlgoOrder({ algoId: Number(stopLossAlgoId) });
        await change(id, { stopLossAlgoId: await placeStop() });
        const cancel = fakeFuturesAccount.Client.prototype.cancelAlgoOrder;
        vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelAlgoOrder').mockImplementation(async function noteStatus(this: InstanceType<typeof fakeFuturesAccount.Client>, request) {
          statusAtTheCancel.push((await rowOf(id)).status!);
          return cancel.call(this, request);
        });
      },
    });

    await new PositionSyncService().syncWallet(wallet);

    expect(statusAtTheCancel).toEqual(['closed']);
    expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]);
  });

  describe('by the timer that closes a trade three seconds after a flat report', () => {
    const flatReport = (): FuturesAccountUpdate => ({
      e: 'ACCOUNT_UPDATE',
      E: EXCHANGE_TIME,
      T: EXCHANGE_TIME,
      a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: '0', ep: '0', cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
    });

    const untilTheTimerDecided = async (id: string): Promise<void> => {
      const info = vi.spyOn(logger, 'info');
      await vi.waitFor(async () => {
        const wasLeft = info.mock.calls.some(([, message]) => String(message).includes('flat-close timer leaves'));
        expect(wasLeft || (await rowOf(id)).status === 'closed').toBe(true);
      }, AFTER_THE_GRACE);
    };

    it('stays open with its stop when the position is held again', async () => {
      const { id, stopLossAlgoId } = await storeWithStop();
      await handleAccountUpdate(stream, wallet.id, flatReport());
      fakeFuturesAccount.hold(QUANTITY, fakeFuturesAccount.MARK_PRICE);

      await untilTheTimerDecided(id);

      await expectOpenWithItsStop(id, stopLossAlgoId!);
    });

    it('stays open with its stop when the position cannot be read', async () => {
      const { id, stopLossAlgoId } = await storeWithStop();
      await handleAccountUpdate(stream, wallet.id, flatReport());
      fakeFuturesAccount.planPositionReads({ refusal: EXCHANGE_DOWN });

      await untilTheTimerDecided(id);

      await expectOpenWithItsStop(id, stopLossAlgoId!);
    });

    it('stays open with its stop when an add fills between the last reading of the position and the close', async () => {
      const { id, stopLossAlgoId } = await storeWithStop();
      await handleAccountUpdate(stream, wallet.id, flatReport());
      fakeFuturesAccount.planPositionReads({
        answersFlat: true,
        beforeTheAnswer: async () => {
          fakeFuturesAccount.hold(OTHER_QUANTITY, fakeFuturesAccount.MARK_PRICE);
          await change(id, { quantity: String(OTHER_QUANTITY) });
        },
      });

      await untilTheTimerDecided(id);

      await expectOpenWithItsStop(id, stopLossAlgoId!);
      expect(parseFloat((await rowOf(id)).quantity)).toBe(OTHER_QUANTITY);
    });

    it('is closed and its stop cancelled when the exchange is still flat', async () => {
      const { id } = await storeWithStop();
      await handleAccountUpdate(stream, wallet.id, flatReport());

      await untilTheTimerDecided(id);

      expect(await rowOf(id)).toMatchObject({ status: 'closed', exitReason: 'EXCHANGE_FLAT' });
      await vi.waitFor(() => expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]));
    });
  });

  describe('closed by position sync because its stop filled while the app was down', () => {
    const restAnAdd = async (newClientOrderId: string): Promise<string> => {
      const { orderId } = await new fakeFuturesAccount.Client().submitNewOrder({
        symbol: SYMBOL, side: 'BUY', type: 'LIMIT', price: ADD_PRICE, quantity: QUANTITY, newClientOrderId,
      });
      return String(orderId);
    };

    const storeAdd = async (entryOrderId: string): Promise<TradeExecution> => {
      await createTestOrder({ userId: wallet.userId, walletId: wallet.id, orderId: entryOrderId, type: 'LIMIT', price: String(ADD_PRICE), status: 'NEW', executedQty: '0' });
      return store({ status: 'pending', entryOrderId, entryOrderType: 'LIMIT', limitEntryPrice: String(ADD_PRICE) });
    };

    const holdTradeWhoseStopFilled = async (): Promise<TradeExecution> => {
      fakeFuturesAccount.hold(QUANTITY, fakeFuturesAccount.MARK_PRICE);
      const trade = await storeWithStop();
      fakeFuturesAccount.triggerProtection(trade.stopLossAlgoId!, { fills: true });
      return trade;
    };

    const restingOf = (orderIds: string[]): number[] => orderIds.map((orderId) => fakeFuturesAccount.restingQuantity(orderId));

    beforeEach(() => {
      stream.connections.clear();
    });

    it('leaves no add of the app resting, and leaves the order placed by hand', async () => {
      const trade = await holdTradeWhoseStopFilled();
      const orderOfTheAdd = await restAnAdd(generateFuturesClientOrderId());
      const add = await storeAdd(orderOfTheAdd);
      const orderWithNoRow = await restAnAdd(generateFuturesClientOrderId());
      const placedByHand = await restAnAdd(HAND_PLACED);

      await new PositionSyncService().syncWallet(wallet);

      expect((await rowOf(trade.id)).status).toBe('closed');
      expect(restingOf([orderOfTheAdd, orderWithNoRow, placedByHand])).toEqual([0, 0, QUANTITY]);
      expect((await rowOf(add.id)).status).toBe('cancelled');
    });

    it('leaves the adds resting when another trade is open on the symbol', async () => {
      const trade = await holdTradeWhoseStopFilled();
      const orderOfTheAdd = await restAnAdd(generateFuturesClientOrderId());
      const add = await storeAdd(orderOfTheAdd);
      const openedDuringThePass = await store({ openedAt: new Date(Date.now() + ONE_HOUR_MS) });

      await new PositionSyncService().syncWallet(wallet);

      expect((await rowOf(trade.id)).status).toBe('closed');
      expect((await rowOf(openedDuringThePass.id)).status).toBe('open');
      expect(restingOf([orderOfTheAdd])).toEqual([QUANTITY]);
      expect((await rowOf(add.id)).status).toBe('pending');
    });

    it('leaves the orders of the app resting when the symbol holds a position again', async () => {
      const trade = await holdTradeWhoseStopFilled();
      const orderOfTheApp = await restAnAdd(generateFuturesClientOrderId());
      fakeFuturesAccount.hold(-QUANTITY, fakeFuturesAccount.MARK_PRICE);

      await new PositionSyncService().syncWallet(wallet);

      expect((await rowOf(trade.id)).status).toBe('closed');
      expect(restingOf([orderOfTheApp])).toEqual([QUANTITY]);
    });
  });

  describe('by the monitor, after the stop of the trade triggered', () => {
    let trade: TradeExecution;
    let other: TradeExecution;

    const tick = async (): Promise<void> => {
      priceStream.lastPositionCheck.clear();
      await priceStream.processPriceUpdate({ symbol: SYMBOL, price: PRICE_BELOW_THE_STOP, timestamp: Date.now(), marketType: 'FUTURES' });
    };

    const poll = async (): Promise<void> => {
      vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(PRICE_BELOW_THE_STOP);
      await positionMonitorService.checkPosition(await rowOf(trade.id));
    };

    const CHECKS: Array<[string, () => Promise<void>]> = [['a tick', tick], ['a poll', poll]];

    const reportTheTrigger = (): Promise<void> => handleAlgoOrderUpdate(stream, wallet.id, stopReport(trade.stopLossAlgoId!, 'TRIGGERED'));

    const marketSells = (): number[] => fakeFuturesAccount.marketOrdersReceived().map(({ quantity }) => quantity);

    const pass = (elapsedMs: number): void => {
      vi.setSystemTime(Date.now() + elapsedMs);
    };

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.spyOn(positionMonitorService, 'updatePrice').mockResolvedValue(undefined);
      vi.spyOn(stream, 'verifyAlgoFillProcessed').mockResolvedValue(undefined);
      fakeFuturesAccount.hold(QUANTITY + OTHER_QUANTITY, fakeFuturesAccount.MARK_PRICE);
      trade = await storeWithStop();
      other = await store({ quantity: String(OTHER_QUANTITY), stopLoss: String(OTHER_STOP_PRICE), stopLossAlgoId: await placeStop(OTHER_QUANTITY, OTHER_STOP_PRICE), stopLossIsAlgo: true });
    });

    const expectNothingSold = async (): Promise<void> => {
      expect(marketSells()).toEqual([]);
      expect(fakeFuturesAccount.positionQuantity()).toBeCloseTo(OTHER_QUANTITY, 8);
      expect((await rowOf(trade.id)).status).toBe('open');
      await expectOpenWithItsStop(other.id, other.stopLossAlgoId!);
    };

    describe.each(CHECKS)('on %s', (_check, check) => {
      it('is not sold again out of the other entry before the fill is reported', async () => {
        fakeFuturesAccount.triggerProtection(trade.stopLossAlgoId!, { fills: true });
        await reportTheTrigger();

        await check();

        await expectNothingSold();
      });

      it('is not sold right after the trigger while the exchange still counts it', async () => {
        await reportTheTrigger();

        await check();

        expect(marketSells()).toEqual([]);
      });

      it('is not sold again after the check delay when the fill was never reported', async () => {
        fakeFuturesAccount.triggerProtection(trade.stopLossAlgoId!, { fills: true });
        await reportTheTrigger();
        pass(FILL_CHECK_DELAY_MS);

        await check();

        await expectNothingSold();
      });

      it('is not sold again by an app that started after the trigger', async () => {
        fakeFuturesAccount.triggerProtection(trade.stopLossAlgoId!, { fills: true });
        await change(trade.id, { exitReason: 'STOP_LOSS', stopLossAlgoId: null });

        await check();

        await expectNothingSold();
      });

      it('is not sold after the check delay while the position cannot be read', async () => {
        fakeFuturesAccount.triggerProtection(trade.stopLossAlgoId!, { fills: true });
        await reportTheTrigger();
        pass(FILL_CHECK_DELAY_MS);
        fakeFuturesAccount.planPositionReads({ refusal: EXCHANGE_DOWN });

        await check();

        await expectNothingSold();
      });

      it('is not sold for its whole size when the trigger filled a part of it that was never reported', async () => {
        fakeFuturesAccount.triggerProtection(trade.stopLossAlgoId!, { fills: false });
        fakeFuturesAccount.hold(OTHER_QUANTITY + PART_LEFT, fakeFuturesAccount.MARK_PRICE);
        await reportTheTrigger();
        pass(FILL_CHECK_DELAY_MS);

        await check();

        expect(marketSells()).toEqual([]);
      });

      it('is sold once, for its own size, after the check delay when the trigger filled nothing', async () => {
        fakeFuturesAccount.triggerProtection(trade.stopLossAlgoId!, { fills: false });
        await reportTheTrigger();
        pass(FILL_CHECK_DELAY_MS);

        await check();
        await check();

        expect(marketSells()).toEqual([QUANTITY]);
        expect((await rowOf(trade.id)).status).toBe('closed');
        await expectOpenWithItsStop(other.id, other.stopLossAlgoId!);
      });
    });
  });

  it('keeps the order row of another wallet when the stream of this one reports the same order id', async () => {
    const otherWallet = await createLiveWallet();
    const orderId = await placeStop();
    await createTestOrder({ userId: otherWallet.userId, walletId: otherWallet.id, orderId, side: 'SELL', type: 'STOP_MARKET', status: 'NEW', executedQty: '0' });
    const statusOfTheOrder = async (): Promise<string | undefined> => {
      const [row] = await getTestDatabase().select({ status: orders.status }).from(orders).where(eq(orders.orderId, orderId));
      return row?.status;
    };

    await handleAlgoOrderUpdate(stream, wallet.id, stopReport(orderId, 'CANCELED'));
    expect(await statusOfTheOrder()).toBe('NEW');

    await handleAlgoOrderUpdate(stream, otherWallet.id, stopReport(orderId, 'CANCELED'));
    expect(await statusOfTheOrder()).toBe('CANCELED');
  });
});
