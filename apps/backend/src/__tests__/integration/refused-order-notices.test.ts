import type { RiskAlertPayload } from '@marketmind/types';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';

const { emitRiskAlert, emitPositionUpdate, logInfo, submitOrder } = vi.hoisted(() => ({
  emitRiskAlert: vi.fn(),
  emitPositionUpdate: vi.fn(),
  logInfo: vi.fn(),
  submitOrder: vi.fn(),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => ({ emitRiskAlert, emitPositionUpdate, emitOrderCancelled: vi.fn(), emitOrderUpdate: vi.fn(), emitPriceUpdate: vi.fn() }),
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => ({ submitOrder }),
}));

vi.mock('../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: () => ({ getSymbolFilters: async () => new Map([['BTCUSDT', { stepSize: 0.001 }]]) }),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: logInfo, warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

import { binancePriceStreamService, type PriceUpdate } from '../../services/binance/binance-price-stream';
import { positionMonitorService } from '../../services/position-monitor';
import { handleConditionalOrderReject } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { REFUSED_LEG_RECHECK_MS } from '../../services/user-stream/refused-order-notice';
import type { FuturesAlgoOrderUpdate, UserStreamContext } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const REASON = 'Due to the order could not be filled immediately, the FOK order has been rejected.';
const STOP_ID = 700001;
const TARGET_ID = 700002;
const ENTRY_ID = 700003;
const NEW_STOP_ID = '700009';
const NEW_STOP = '48900.00000000';
const PRICE_ABOVE_THE_STOP = 50_500;
const PRICE_BELOW_THE_STOP = 48_000;
const STOP_HELD = { stopLoss: '49000.00000000', stopLossAlgoId: String(STOP_ID) };
const TARGET_HELD = { takeProfit: '52000.00000000', takeProfitAlgoId: String(TARGET_ID) };
const STOP_GONE = { stopLoss: null, stopLossAlgoId: null, stopLossOrderId: null };
const TARGET_GONE = { takeProfit: null, takeProfitAlgoId: null, takeProfitOrderId: null };
const priceStream = binancePriceStreamService as unknown as {
  lastPositionCheck: Map<string, number>;
  processPriceUpdate: (update: PriceUpdate) => Promise<void>;
};
const NO_NOTICE_NEEDED = expect.stringContaining('needs no notice');
const ctx = { connections: new Map() } as unknown as UserStreamContext;

const noticesSent = (): RiskAlertPayload[] => emitRiskAlert.mock.calls.map(([, alert]) => alert as RiskAlertPayload);

describe('notices of an order the exchange refused', () => {
  let walletId: string;
  let userId: string;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    submitOrder.mockRejectedValue(new Error('the test exchange fills nothing'));
    binancePriceStreamService.invalidateExecutionCache();
    vi.spyOn(positionMonitorService, 'updatePrice').mockResolvedValue(undefined);
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'key', apiSecret: 'secret' });
    userId = user.id;
    walletId = wallet.id;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(globalThis, 'setTimeout');
  });

  afterEach(() => {
    vi.mocked(globalThis.setTimeout).mockRestore();
    vi.useRealTimers();
  });

  const storeTrade = async (overrides: Partial<typeof tradeExecutions.$inferInsert> = {}): Promise<string> => {
    const id = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id,
      userId,
      walletId,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: '50000',
      quantity: '0.1',
      status: 'open',
      marketType: 'FUTURES',
      stopLoss: '49000',
      stopLossAlgoId: String(STOP_ID),
      takeProfit: '52000',
      takeProfitAlgoId: String(TARGET_ID),
      leverage: 10,
      openedAt: new Date(),
      ...overrides,
    });
    return id;
  };

  const storePendingEntry = async (): Promise<string> => {
    await createTestOrder({ userId, walletId, orderId: String(ENTRY_ID), type: 'STOP_MARKET', status: 'NEW', executedQty: '0' });
    return storeTrade({ status: 'pending', entryOrderId: String(ENTRY_ID), stopLossAlgoId: null, takeProfitAlgoId: null });
  };

  const rowOf = async (id: string): Promise<TradeExecution | undefined> =>
    (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)))[0];

  const change = async (id: string, values: Partial<TradeExecution>): Promise<void> => {
    await getTestDatabase().update(tradeExecutions).set(values).where(eq(tradeExecutions.id, id));
  };

  const refuseWhenTriggered = (orderId: number): Promise<void> =>
    handleConditionalOrderReject(ctx, walletId, { e: 'CONDITIONAL_ORDER_TRIGGER_REJECT', E: 1, T: 1, or: { s: SYMBOL, i: orderId, r: REASON } });

  const reportAlgo = (orderId: number, status: 'REJECTED' | 'EXPIRED', executedQuantity = '0'): Promise<void> =>
    handleAlgoOrderUpdate(ctx, walletId, {
      e: 'ALGO_UPDATE',
      E: 1,
      T: 1,
      o: { s: SYMBOL, aid: orderId, X: status, o: 'STOP_MARKET', ps: 'BOTH', aq: executedQuantity },
    } as FuturesAlgoOrderUpdate);

  const waitForAWriteBlockedByAnother = async (isSettled: () => boolean): Promise<void> => {
    while (!isSettled()) {
      const { rows } = await getTestDatabase().execute<{ blocked: string }>(
        sql`SELECT count(*) AS blocked FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (Number(rows[0]?.blocked) > 0) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  const tick = async (price: number): Promise<void> => {
    priceStream.lastPositionCheck.clear();
    await priceStream.processPriceUpdate({ symbol: SYMBOL, price, timestamp: Date.now(), marketType: 'FUTURES' });
  };

  const poll = async (price: number): Promise<void> => {
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(price);
    const openTrades = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.status, 'open'));
    for (const trade of openTrades) await positionMonitorService.checkPosition(trade);
  };

  const waitForTheRecheck = (): void => {
    vi.advanceTimersByTime(REFUSED_LEG_RECHECK_MS);
  };

  const expectNoNotice = async (): Promise<void> => {
    await vi.waitFor(() => expect(logInfo).toHaveBeenCalledWith(expect.anything(), NO_NOTICE_NEEDED));
    expect(noticesSent()).toEqual([]);
  };

  it.each([
    ['stop loss', STOP_ID, 'stopRejected', { stopLossAlgoId: null, takeProfitAlgoId: String(TARGET_ID) }],
    ['take profit', TARGET_ID, 'targetRejected', { stopLossAlgoId: String(STOP_ID), takeProfitAlgoId: null }],
  ])('names the trade that held the refused %s, not another one on the symbol', async (_leg, orderId, key, idsLeft) => {
    await storeTrade({ side: 'SHORT', stopLossAlgoId: '1', takeProfitAlgoId: '2' });
    const id = await storeTrade();

    await refuseWhenTriggered(orderId);
    expect(noticesSent()).toEqual([]);
    waitForTheRecheck();

    await vi.waitFor(() => expect(noticesSent()).toEqual([
      expect.objectContaining({
        type: 'ORDER_REJECTED',
        level: 'critical',
        positionId: id,
        translation: { key, params: { symbol: SYMBOL, side: 'LONG', reason: REASON } },
      }),
    ]));
    expect(await rowOf(id)).toMatchObject({ status: 'open', ...idsLeft });
  });

  it('sends no empty reason when only the algo update reports the refusal', async () => {
    const id = await storeTrade();

    await reportAlgo(STOP_ID, 'EXPIRED');
    waitForTheRecheck();

    await vi.waitFor(() => expect(noticesSent()).toEqual([
      expect.objectContaining({ positionId: id, translation: { key: 'stopRejectedWithoutReason', params: { symbol: SYMBOL, side: 'LONG' } } }),
    ]));
  });

  it('sends one notice, with the reason, when both events report the same refusal', async () => {
    await storeTrade();

    await reportAlgo(STOP_ID, 'REJECTED');
    await refuseWhenTriggered(STOP_ID);
    waitForTheRecheck();

    await vi.waitFor(() => expect(noticesSent().map(({ translation }) => translation?.key)).toEqual(['stopRejected']));
  });

  it('stays silent when the refusal comes before the fill that closes the trade', async () => {
    const id = await storeTrade();

    await reportAlgo(STOP_ID, 'EXPIRED');
    await change(id, { status: 'closed', closedAt: new Date() });
    waitForTheRecheck();

    await expectNoNotice();
  });

  it.each([
    ['conditional order reject', () => refuseWhenTriggered(STOP_ID)],
    ['algo update', () => reportAlgo(STOP_ID, 'EXPIRED')],
  ])('stays silent when the trade closed before the refusal arrives as a %s', async (_event, refuse) => {
    await storeTrade({ status: 'closed', closedAt: new Date(), stopLossAlgoId: null, takeProfitAlgoId: null });

    await refuse();

    expect(setTimeout).not.toHaveBeenCalledWith(expect.anything(), REFUSED_LEG_RECHECK_MS);
    expect(noticesSent()).toEqual([]);
  });

  it('stays silent when the trade got another stop during the wait', async () => {
    const id = await storeTrade();

    await refuseWhenTriggered(STOP_ID);
    await change(id, { stopLoss: '48900', stopLossAlgoId: NEW_STOP_ID });
    waitForTheRecheck();

    await expectNoNotice();
  });

  describe.each([
    ['a conditional order reject', refuseWhenTriggered],
    ['a rejected algo update', (orderId: number) => reportAlgo(orderId, 'REJECTED')],
    ['an expired algo update', (orderId: number) => reportAlgo(orderId, 'EXPIRED')],
  ])('the trade after %s', (_event, report) => {
    it.each([
      ['stop', STOP_ID, { ...STOP_GONE, ...TARGET_HELD }],
      ['target', TARGET_ID, { ...STOP_HELD, ...TARGET_GONE }],
    ])('keeps its %s until the recheck and then loses the id and the price of that leg only', async (_leg, orderId, expected) => {
      const otherId = await storeTrade({ side: 'SHORT', stopLossAlgoId: '1', takeProfitAlgoId: '2' });
      const id = await storeTrade();

      await report(orderId);
      expect(await rowOf(id)).toMatchObject({ ...STOP_HELD, ...TARGET_HELD });
      waitForTheRecheck();

      await vi.waitFor(() => expect(noticesSent()).toHaveLength(1));
      expect(await rowOf(id)).toMatchObject({ status: 'open', ...expected });
      expect(await rowOf(otherId)).toMatchObject({ ...STOP_HELD, stopLossAlgoId: '1', ...TARGET_HELD, takeProfitAlgoId: '2' });
    });

    it('loses a stop that it holds by the regular order id', async () => {
      const id = await storeTrade({ stopLossAlgoId: null, stopLossOrderId: String(STOP_ID) });

      await report(STOP_ID);
      waitForTheRecheck();

      await vi.waitFor(() => expect(noticesSent()).toHaveLength(1));
      expect(await rowOf(id)).toMatchObject({ ...STOP_GONE, ...TARGET_HELD });
    });

    it('reaches the screen and the price monitor without the stop', async () => {
      const invalidateCache = vi.spyOn(binancePriceStreamService, 'invalidateExecutionCache');
      const id = await storeTrade();

      await report(STOP_ID);
      waitForTheRecheck();

      await vi.waitFor(() => expect(noticesSent()).toHaveLength(1));
      expect(emitPositionUpdate).toHaveBeenCalledWith(walletId, expect.objectContaining({ id, ...STOP_GONE }));
      expect(invalidateCache).toHaveBeenCalledWith(SYMBOL);
    });

    it.each([
      ['price tick', tick],
      ['poll', poll],
    ])('is not closed by a %s on the crossed stop, before or after the recheck', async (_check, check) => {
      const id = await storeTrade();
      await tick(PRICE_ABOVE_THE_STOP);

      await report(STOP_ID);
      await check(PRICE_BELOW_THE_STOP);
      waitForTheRecheck();
      await vi.waitFor(() => expect(noticesSent()).toHaveLength(1));
      await check(PRICE_BELOW_THE_STOP);

      expect(submitOrder).not.toHaveBeenCalled();
      expect(await rowOf(id)).toMatchObject({ status: 'open', ...STOP_GONE });
    });

    it('keeps the price of the leg in its history when it closes before the recheck', async () => {
      const id = await storeTrade();

      await report(TARGET_ID);
      await change(id, { status: 'closed', closedAt: new Date() });
      waitForTheRecheck();

      await expectNoNotice();
      expect(await rowOf(id)).toMatchObject({ status: 'closed', ...STOP_HELD, ...TARGET_HELD });
    });

    it('keeps a stop that replaced the refused one before the recheck', async () => {
      const id = await storeTrade();

      await report(STOP_ID);
      await change(id, { stopLoss: NEW_STOP, stopLossAlgoId: NEW_STOP_ID });
      waitForTheRecheck();

      await expectNoNotice();
      expect(await rowOf(id)).toMatchObject({ stopLoss: NEW_STOP, stopLossAlgoId: NEW_STOP_ID, ...TARGET_HELD });
    });

    it('keeps a stop that is being written while the recheck runs', async () => {
      const id = await storeTrade();
      const hasSettled = (): boolean => noticesSent().length > 0 || logInfo.mock.calls.some(([, text]) => String(text).includes('needs no notice'));

      await report(STOP_ID);
      await getTestDatabase().transaction(async (transaction) => {
        await transaction.update(tradeExecutions).set({ stopLoss: NEW_STOP, stopLossAlgoId: NEW_STOP_ID }).where(eq(tradeExecutions.id, id));
        waitForTheRecheck();
        await waitForAWriteBlockedByAnother(hasSettled);
      });

      await expectNoNotice();
      expect(await rowOf(id)).toMatchObject({ stopLoss: NEW_STOP, stopLossAlgoId: NEW_STOP_ID, ...TARGET_HELD });
    });
  });

  it.each([
    ['price tick', tick],
    ['poll', poll],
  ])('a %s does send an exit order for a crossed stop price that has no order', async (_check, check) => {
    await storeTrade({ stopLossAlgoId: null });

    await check(PRICE_BELOW_THE_STOP).catch(() => undefined);

    expect(submitOrder).toHaveBeenCalledWith(expect.objectContaining({ symbol: SYMBOL, side: 'SELL', reduceOnly: true }));
  });

  it('names the order when no trade holds it', async () => {
    await storeTrade();

    await refuseWhenTriggered(999);

    expect(noticesSent()).toEqual([
      expect.objectContaining({
        level: 'warning',
        translation: { key: 'conditionalOrderRejected', params: { symbol: SYMBOL, orderId: '999', reason: REASON } },
      }),
    ]);
  });

  it('sends nothing for an algo update about an order no trade holds', async () => {
    await storeTrade();

    await reportAlgo(999, 'EXPIRED');

    expect(setTimeout).not.toHaveBeenCalledWith(expect.anything(), REFUSED_LEG_RECHECK_MS);
    expect(noticesSent()).toEqual([]);
  });

  it.each([
    ['refused at the trigger', () => refuseWhenTriggered(ENTRY_ID), 'entryRejected'],
    ['refused in an algo update', () => reportAlgo(ENTRY_ID, 'REJECTED'), 'entryRejected'],
    ['expired', () => reportAlgo(ENTRY_ID, 'EXPIRED'), 'entryExpired'],
  ])('tells once about an entry %s', async (_case, report, key) => {
    const id = await storePendingEntry();

    await report();
    await reportAlgo(ENTRY_ID, 'REJECTED');

    expect((await rowOf(id))?.status).toBe('cancelled');
    expect(noticesSent()).toEqual([
      expect.objectContaining({ level: 'warning', translation: { key, params: { symbol: SYMBOL, side: 'LONG' } } }),
    ]);
  });

  it('does not say that nothing opened when part of the entry filled', async () => {
    await storePendingEntry();

    await reportAlgo(ENTRY_ID, 'EXPIRED', '0.04');

    expect(noticesSent()).toEqual([]);
  });
});
