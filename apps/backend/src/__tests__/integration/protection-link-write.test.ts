import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrderParams } from '../../exchange';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const exchange = createFakeFuturesExchange();
const { mockEmitNotification, mockGetPositions, mockWarn } = vi.hoisted(() => ({ mockEmitNotification: vi.fn(), mockGetPositions: vi.fn(), mockWarn: vi.fn() }));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof exchange.clientFor>[0]) => exchange.clientFor(wallet),
}));

vi.mock('../../services/binance/binance-futures-client', () => ({
  createBinanceFuturesClient: vi.fn(() => ({
    getAlgoOrder: async ({ algoId }: { algoId: number }) => ({ algoId, algoStatus: 'CANCELED', updateTime: Date.now() }),
  })),
  getOpenAlgoOrders: () => exchange.client.getOpenAlgoOrders(),
  getPositions: (...args: unknown[]) => mockGetPositions(...args),
  isPaperWallet: vi.fn((wallet: { walletType: string }) => wallet.walletType === 'paper'),
}));

vi.mock('../../services/binance/binance-futures-orders', () => ({
  getOpenOrders: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => ({
    emitNotification: mockEmitNotification,
    emitRiskAlert: vi.fn(),
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitPositionUpdate: vi.fn(),
    emitTradeNotification: vi.fn(),
  }),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: mockWarn, error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: (error: unknown) => String(error),
}));

import { OrderSyncService } from '../../services/order-sync/order-sync';
import { PROTECTION_RETRY_DELAYS_MS } from '../../services/protection/protection-retry';
import { applyStopLossUpdate } from '../../services/trailing-stop/trailing-stop-apply';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import type { UserStreamContext } from '../../services/user-stream/types';

const SYMBOL = 'BTCUSDT';
const STOP = '95';
const TARGET = '120';
const SIZE_BEFORE_ADD = '0.003';
const SIZE_AFTER_ADD = '0.005';
const STOP_SET_BY_HAND = '97';
const STILL_NOT_WRITTEN = '[FuturesUserStream] Resized protection orders still not written to the execution';

type ProtectionType = Extract<FuturesAlgoOrderParams['type'], 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'>;

const placeOnExchange = (type: ProtectionType, triggerPrice: string, quantity: string) =>
  exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity, reduceOnly: true });

const refuseWritesToExecutions = async () => {
  const database = getTestDatabase();
  await database.execute(sql`CREATE OR REPLACE FUNCTION refuse_execution_write() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'write refused'; END; $$ LANGUAGE plpgsql`);
  await database.execute(sql`CREATE OR REPLACE TRIGGER refuse_execution_write BEFORE UPDATE ON trade_executions FOR EACH STATEMENT EXECUTE FUNCTION refuse_execution_write()`);
};

const acceptWritesToExecutions = () => getTestDatabase().execute(sql`DROP TRIGGER IF EXISTS refuse_execution_write ON trade_executions`);

const openGrownPosition = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
  const oldStop = placeOnExchange('STOP_MARKET', STOP, SIZE_BEFORE_ADD);
  const oldTarget = placeOnExchange('TAKE_PROFIT_MARKET', TARGET, SIZE_BEFORE_ADD);
  mockGetPositions.mockResolvedValue([{ symbol: SYMBOL, positionAmt: SIZE_AFTER_ADD }]);
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    quantity: SIZE_AFTER_ADD,
    status: 'open',
    marketType: 'FUTURES',
    stopLoss: STOP,
    takeProfit: TARGET,
    stopLossAlgoId: oldStop.algoId,
    takeProfitAlgoId: oldTarget.algoId,
  });
  const ctx = { getCachedWallet: async () => wallet } as unknown as UserStreamContext;
  const resize = () => executeDebouncedSlTpUpdate({ ctx, executionId: execution.id, walletId: wallet.id, symbol: SYMBOL });
  return { caller: createAuthenticatedCaller(user, session), execution, oldStop, oldTarget, resize };
};

const readRow = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!row) throw new Error(`Execution ${executionId} not found`);
  return row;
};

const linkedIds = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  return { stop: row?.stopLossAlgoId, target: row?.takeProfitAlgoId };
};

const idsOnExchange = () => {
  const [stop, ...otherStops] = exchange.openAlgoOrders('STOP_MARKET');
  const [target, ...otherTargets] = exchange.openAlgoOrders('TAKE_PROFIT_MARKET');
  expect([...otherStops, ...otherTargets]).toEqual([]);
  return { stop: stop?.algoId, target: target?.algoId };
};

const failedRetries = () => mockWarn.mock.calls.filter(([, message]) => message === STILL_NOT_WRITTEN).length;

const failEveryRetry = async () => {
  for (const [index, delay] of PROTECTION_RETRY_DELAYS_MS.entries()) {
    await vi.advanceTimersByTimeAsync(delay);
    await vi.waitFor(() => expect(failedRetries()).toBe(index + 1));
  }
};

describe('resized protection orders whose ids could not be written to the execution', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.reset();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(async () => {
    vi.clearAllTimers();
    vi.useRealTimers();
    await acceptWritesToExecutions();
  });

  it('count as placed, and only the write is tried again after the first pause', async () => {
    const { execution, oldStop, oldTarget, resize } = await openGrownPosition();
    await refuseWritesToExecutions();

    const outcome = await resize();

    const placed = idsOnExchange();
    expect(outcome).toEqual({ executionOpen: true, stopLoss: 'PLACED', takeProfit: 'PLACED', refusals: [] });
    expect(placed.stop).not.toBe(oldStop.algoId);
    expect(await linkedIds(execution.id)).toEqual({ stop: oldStop.algoId, target: oldTarget.algoId });

    await acceptWritesToExecutions();
    await vi.advanceTimersByTimeAsync(PROTECTION_RETRY_DELAYS_MS[0]);
    await vi.waitFor(async () => expect(await linkedIds(execution.id)).toEqual(placed));

    expect(idsOnExchange()).toEqual(placed);
    expect(exchange.acceptedSubmissions('STOP_MARKET')).toHaveLength(1);
  });

  it('keep a newer run from sending anything while the write still fails', async () => {
    const { resize } = await openGrownPosition();
    await refuseWritesToExecutions();
    await resize();
    const placed = idsOnExchange();

    const outcome = await resize();

    expect(outcome.reasonNotRun).toContain('trade_executions');
    expect(idsOnExchange()).toEqual(placed);
    expect(exchange.acceptedSubmissions('STOP_MARKET')).toHaveLength(1);
  });

  it('are linked by the next run, which sends no second order, even after the last pause', async () => {
    const { execution, resize } = await openGrownPosition();
    await refuseWritesToExecutions();
    await resize();
    const placed = idsOnExchange();
    await failEveryRetry();
    await acceptWritesToExecutions();

    await resize();

    expect(await linkedIds(execution.id)).toEqual(placed);
    expect(idsOnExchange()).toEqual(placed);
    expect(exchange.acceptedSubmissions('STOP_MARKET')).toHaveLength(1);
  });

  it('do not replace an order the row was given in the meantime', async () => {
    const { execution, resize } = await openGrownPosition();
    await refuseWritesToExecutions();
    await resize();
    const placed = idsOnExchange();
    await acceptWritesToExecutions();
    const stopSetByHand = placeOnExchange('STOP_MARKET', STOP_SET_BY_HAND, SIZE_AFTER_ADD);
    await getTestDatabase().update(tradeExecutions).set({ stopLossAlgoId: stopSetByHand.algoId, stopLoss: STOP_SET_BY_HAND }).where(eq(tradeExecutions.id, execution.id));

    await vi.advanceTimersByTimeAsync(PROTECTION_RETRY_DELAYS_MS[0]);
    await vi.waitFor(async () => expect((await linkedIds(execution.id)).target).toBe(placed.target));

    expect((await linkedIds(execution.id)).stop).toBe(stopSetByHand.algoId);
  });

  it('are adopted by an order sync that runs before the retry, with no notice of a vanished stop', async () => {
    const { execution, resize } = await openGrownPosition();
    await refuseWritesToExecutions();
    await resize();
    const placed = idsOnExchange();
    await acceptWritesToExecutions();

    await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });

    expect(await linkedIds(execution.id)).toEqual(placed);
    expect(idsOnExchange()).toEqual(placed);
    expect(mockEmitNotification).not.toHaveBeenCalled();
  });

  describe('when the stop is changed before they are written', () => {
    const resizeWithoutWritingTheIds = async () => {
      const position = await openGrownPosition();
      await refuseWritesToExecutions();
      await position.resize();
      return { ...position, placed: idsOnExchange() };
    };

    it('are written before a chart edit, which replaces the stop that is really on the exchange', async () => {
      const { caller, execution, placed } = await resizeWithoutWritingTheIds();
      await acceptWritesToExecutions();

      await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: Number(STOP_SET_BY_HAND) });

      const row = await readRow(execution.id);
      const [stop, ...otherStops] = exchange.openAlgoOrders('STOP_MARKET');
      expect(otherStops).toEqual([]);
      expect(stop?.triggerPrice).toBe(STOP_SET_BY_HAND);
      expect(row).toMatchObject({ stopLossAlgoId: stop?.algoId, takeProfitAlgoId: placed.target });
      expect(parseFloat(row.stopLoss ?? '0')).toBe(Number(STOP_SET_BY_HAND));
    });

    it('refuse a chart edit that places nothing while they still cannot be written', async () => {
      const { caller, execution, placed } = await resizeWithoutWritingTheIds();

      await expect(caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: Number(STOP_SET_BY_HAND) })).rejects.toThrow(
        'The new stop loss and take profit could not be saved yet. Nothing was changed. Try again in a moment.',
      );

      expect(idsOnExchange()).toEqual(placed);
    });

    it.each([
      ['stopLoss', { stop: undefined, stopLoss: null, takeProfit: TARGET }],
      ['takeProfit', { target: undefined, stopLoss: STOP, takeProfit: null }],
    ] as const)('are written before the %s is removed, so the order that is really on the exchange is cancelled', async (type, { stopLoss, takeProfit, ...removed }) => {
      const { caller, execution, placed } = await resizeWithoutWritingTheIds();
      await acceptWritesToExecutions();

      await caller.trading.cancelIndividualProtectionOrder({ executionIds: [execution.id], type });

      const left = { ...placed, ...removed };
      const row = await readRow(execution.id);
      expect(idsOnExchange()).toEqual(left);
      expect(row).toMatchObject({ stopLossAlgoId: left.stop ?? null, takeProfitAlgoId: left.target ?? null });
      expect([row.stopLoss, row.takeProfit].map((price) => price && parseFloat(price))).toEqual([stopLoss, takeProfit].map((price) => price && parseFloat(price)));
    });

    it('refuse the removal of a stop while they still cannot be written, and leave every row of the request as it was', async () => {
      const { caller, execution, placed } = await resizeWithoutWritingTheIds();
      const otherEntry = await createTestTradeExecution({ userId: execution.userId, walletId: execution.walletId, symbol: SYMBOL, side: 'LONG', quantity: SIZE_BEFORE_ADD, stopLoss: STOP });
      const rows = () => Promise.all([otherEntry.id, execution.id].map(readRow));
      const before = await rows();

      await expect(caller.trading.cancelIndividualProtectionOrder({ executionIds: [otherEntry.id, execution.id], type: 'stopLoss' })).rejects.toThrow(
        'The new stop loss and take profit could not be saved yet. Nothing was changed. Try again in a moment.',
      );

      expect(idsOnExchange()).toEqual(placed);
      expect(await rows()).toEqual(before);
    });

    it('are written by a trailing move, and the next one replaces the stop that is really on the exchange', async () => {
      const { execution, placed } = await resizeWithoutWritingTheIds();
      await acceptWritesToExecutions();

      const firstMove = await applyStopLossUpdate({ execution, newStopLoss: Number(STOP_SET_BY_HAND), oldStopLoss: Number(STOP) });
      expect([firstMove, idsOnExchange(), await linkedIds(execution.id)]).toEqual([false, placed, placed]);

      const nextMove = await applyStopLossUpdate({
        execution: await readRow(execution.id),
        newStopLoss: Number(STOP_SET_BY_HAND),
        oldStopLoss: Number(STOP),
      });
      const afterTheMove = idsOnExchange();
      expect(nextMove).toBe(true);
      expect(afterTheMove.stop).not.toBe(placed.stop);
      expect(await linkedIds(execution.id)).toEqual(afterTheMove);
    });

    it('hold a trailing move back, with no notice, while they still cannot be written', async () => {
      const { execution, placed } = await resizeWithoutWritingTheIds();

      const moved = await applyStopLossUpdate({ execution, newStopLoss: Number(STOP_SET_BY_HAND), oldStopLoss: Number(STOP) });

      expect(moved).toBe(false);
      expect(idsOnExchange()).toEqual(placed);
      expect(mockEmitNotification).not.toHaveBeenCalled();
    });
  });
});
