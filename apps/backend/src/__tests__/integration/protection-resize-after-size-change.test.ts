import type { TradingSetup } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrderParams } from '../../exchange';
import { createAndExecuteTrade } from '../../services/auto-trading/execution/trade-record-manager';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { createProtectionResizeScheduler, executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import type { UserStreamContext } from '../../services/user-stream/types';
import type { WatcherLogBuffer } from '../../services/auto-trading/watcher-batch-logger';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeSpotExchange } from '../helpers/fake-spot-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const STOP = 95;
const TARGET = 120;
const SIZE_BEFORE_ADD = '0.003';
const ADDED_SIZE = 0.002;
const SIZE_AFTER_ADD = '0.005';
const SIZE_AFTER_PARTIAL_CLOSE = '0.001';
const ADD_FILL_PRICE = 101;
const ADD_OWN_STOP = 96;
const ADD_OWN_TARGET = 118;
const EXCHANGE_REJECTION = 'Order would immediately trigger.';
const ADD_STOP = '96.1234';
const ADD_STOP_AS_SENT = '96.123';
const ADD_TARGET = '124.5678';
const ADD_TARGET_AS_SENT = '124.568';

type ProtectionType = Extract<FuturesAlgoOrderParams['type'], 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'>;
type TestWallet = Awaited<ReturnType<typeof createTestWallet>>;

const { socket } = vi.hoisted(() => ({ socket: { service: null as { emitNotification: ReturnType<typeof vi.fn> } | null } }));

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => socket.service,
}));

const exchange = createFakeFuturesExchange();
const spot = createFakeSpotExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: TestWallet) => exchange.clientFor(wallet),
  getSpotClient: () => spot.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

const placeOnExchange = (type: ProtectionType, triggerPrice: number, quantity: string, reduceOnly = true) =>
  exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice: String(triggerPrice), quantity, reduceOnly });

const openOrders = (type: ProtectionType) =>
  exchange.openAlgoOrders(type).map((order) => ({ algoId: order.algoId, quantity: order.quantity, triggerPrice: order.triggerPrice }));

const fewestOpenDuringRequests = (type: ProtectionType): number => {
  const counts = exchange.openCountAfterEachRequest(type);
  if (counts.length === 0) throw new Error(`No request reached the exchange for ${type}`);
  return Math.min(...counts);
};

const readExecution = async (id: string) => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)).limit(1);
  if (!stored) throw new Error(`Execution ${id} not found`);
  return stored;
};

const openProtectedPosition = async (walletType: 'live' | 'paper', quantity: string) => {
  const { user } = await createAuthenticatedUser();
  const wallet = walletType === 'paper'
    ? await createTestWallet({ userId: user.id, walletType })
    : await createTestWallet({ userId: user.id, walletType, apiKey: 'live-key', apiSecret: 'live-secret' });
  const linkedStop = walletType === 'paper' ? null : placeOnExchange('STOP_MARKET', STOP, SIZE_BEFORE_ADD);
  const linkedTarget = walletType === 'paper' ? null : placeOnExchange('TAKE_PROFIT_MARKET', TARGET, SIZE_BEFORE_ADD);
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity,
    status: 'open',
    marketType: 'FUTURES',
    stopLoss: String(STOP),
    takeProfit: String(TARGET),
    stopLossAlgoId: linkedStop?.algoId,
    takeProfitAlgoId: linkedTarget?.algoId,
  });
  return { user, wallet, execution, linkedStop, linkedTarget };
};

const userStreamContextFor = (wallet: TestWallet): UserStreamContext => ({
  connections: new Map(),
  getCachedWallet: vi.fn().mockResolvedValue(wallet),
  invalidateWalletCache: vi.fn(),
  withPyramidLock: async (_walletId, _symbol, fn) => fn(),
  mergeIntoExistingPosition: vi.fn().mockResolvedValue(undefined),
  syncPositionFromExchange: vi.fn().mockResolvedValue(false),
  scheduleDebouncedSlTpUpdate: vi.fn(),
  cancelPendingEntryOrders: vi.fn().mockResolvedValue(undefined),
  closeResidualPosition: vi.fn().mockResolvedValue(undefined),
  verifyAlgoFillProcessed: vi.fn().mockResolvedValue(undefined),
  recentAlgoEntrySymbols: new Map(),
});

const resizeLinkedProtectionTo = async (quantity: string) => {
  const position = await openProtectedPosition('live', quantity);
  const resize = () => executeDebouncedSlTpUpdate({
    ctx: userStreamContextFor(position.wallet),
    executionId: position.execution.id,
    walletId: position.wallet.id,
    symbol: SYMBOL,
  });
  return { ...position, resize };
};

const resizeAfterManualAdd = () => resizeLinkedProtectionTo(SIZE_AFTER_ADD);

const pyramidSetup = { type: 'larry-williams-9.1', direction: 'LONG', entryPrice: ADD_FILL_PRICE, stopLoss: ADD_OWN_STOP, takeProfit: ADD_OWN_TARGET, confidence: 80, riskRewardRatio: 2 } as TradingSetup;

const silentLogBuffer = { addRejection: vi.fn(), addTradeExecution: vi.fn(), log: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as WatcherLogBuffer;

const watcherOf = (wallet: TestWallet, marketType: 'FUTURES' | 'SPOT') =>
  ({ walletId: wallet.id, userId: wallet.userId, symbol: SYMBOL, interval: '1h', marketType, enabledStrategies: [], isManual: false, lastProcessedTime: 0 }) as unknown as ActiveWatcher;

const pyramidIntoPosition = async (walletType: 'live' | 'paper') => {
  const position = await openProtectedPosition(walletType, SIZE_BEFORE_ADD);
  const config = await createTestAutoTradingConfig({ userId: position.user.id, walletId: position.wallet.id });
  const watcher = watcherOf(position.wallet, 'FUTURES');
  const addOwnProtection = { stop: null as ReturnType<typeof placeOnExchange> | null, target: null as ReturnType<typeof placeOnExchange> | null };
  const pyramid = () => createAndExecuteTrade({
    watcher,
    setup: pyramidSetup,
    effectiveTakeProfit: ADD_OWN_TARGET,
    wallet: position.wallet,
    config,
    dynamicSize: { quantity: ADDED_SIZE, sizePercent: 10 },
    isLiveExecution: walletType === 'live',
    logBuffer: silentLogBuffer,
    sameDirectionPositions: [position.execution],
    executeLiveOrderFn: async () => {
      addOwnProtection.stop = placeOnExchange('STOP_MARKET', ADD_OWN_STOP, String(ADDED_SIZE));
      addOwnProtection.target = placeOnExchange('TAKE_PROFIT_MARKET', ADD_OWN_TARGET, String(ADDED_SIZE));
      return {
        entryOrderId: null,
        actualEntryPrice: ADD_FILL_PRICE,
        actualQuantity: ADDED_SIZE,
        actualEntryFee: null,
        stopLossOrderId: null,
        takeProfitOrderId: null,
        stopLossAlgoId: addOwnProtection.stop.algoId,
        takeProfitAlgoId: addOwnProtection.target.algoId,
        stopLossIsAlgo: true,
        takeProfitIsAlgo: true,
        orderListId: null,
      };
    },
    executePaperOrderFn: async () => ({ actualEntryPrice: ADD_FILL_PRICE, actualQuantity: ADDED_SIZE }),
  });
  return { ...position, addOwnProtection, pyramid };
};

const pyramidIntoSpotPosition = async () => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'SPOT', apiKey: 'live-key', apiSecret: 'live-secret' });
  spot.holdBaseAsset(parseFloat(SIZE_AFTER_ADD));
  const positionStop = spot.placeOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_LOSS_LIMIT', quantity: parseFloat(SIZE_BEFORE_ADD), stopPrice: STOP, price: STOP });
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: SIZE_BEFORE_ADD,
    status: 'open',
    marketType: 'SPOT',
    stopLoss: String(STOP),
    stopLossOrderId: positionStop.orderId,
  });
  const config = await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id });
  const addOwnStops: string[] = [];
  const pyramid = () => createAndExecuteTrade({
    watcher: watcherOf(wallet, 'SPOT'),
    setup: pyramidSetup,
    effectiveTakeProfit: ADD_OWN_TARGET,
    wallet,
    config,
    dynamicSize: { quantity: ADDED_SIZE, sizePercent: 10 },
    isLiveExecution: true,
    logBuffer: silentLogBuffer,
    sameDirectionPositions: [execution],
    executeLiveOrderFn: async () => {
      const addOwnStop = spot.placeOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_LOSS_LIMIT', quantity: ADDED_SIZE, stopPrice: ADD_OWN_STOP, price: ADD_OWN_STOP });
      addOwnStops.push(addOwnStop.orderId);
      return {
        entryOrderId: null,
        actualEntryPrice: ADD_FILL_PRICE,
        actualQuantity: ADDED_SIZE,
        actualEntryFee: null,
        stopLossOrderId: addOwnStop.orderId,
        takeProfitOrderId: null,
        stopLossAlgoId: null,
        takeProfitAlgoId: null,
        stopLossIsAlgo: false,
        takeProfitIsAlgo: false,
        orderListId: null,
      };
    },
    executePaperOrderFn: async () => null,
  });
  return { positionStop, addOwnStops, pyramid };
};

describe('resizing the stop and the target after the position size changes', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    spot.reset();
    socket.service = null;
  });

  describe('after a manual add is merged into the position', () => {
    it('never leaves the position without a stop on the exchange', async () => {
      const { resize } = await resizeAfterManualAdd();

      await resize();

      expect(fewestOpenDuringRequests('STOP_MARKET')).toBeGreaterThanOrEqual(1);
    });

    it('ends with exactly one stop and one target at the new size, both linked on the row', async () => {
      const { execution, linkedStop, linkedTarget, resize } = await resizeAfterManualAdd();

      await resize();

      const stops = openOrders('STOP_MARKET');
      const targets = openOrders('TAKE_PROFIT_MARKET');
      const stored = await readExecution(execution.id);
      expect(stops.map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_ADD, String(STOP)]]);
      expect(targets.map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_ADD, String(TARGET)]]);
      expect(stops[0]?.algoId).not.toBe(linkedStop?.algoId);
      expect(targets[0]?.algoId).not.toBe(linkedTarget?.algoId);
      expect(stored.stopLossAlgoId).toBe(stops[0]?.algoId);
      expect(stored.takeProfitAlgoId).toBe(targets[0]?.algoId);
      expect(stored.stopLossIsAlgo).toBe(true);
      expect(stored.takeProfitIsAlgo).toBe(true);
    });

    it('keeps the old stop and its link on the row when the exchange rejects the new stop', async () => {
      const { execution, linkedStop, resize } = await resizeAfterManualAdd();
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'STOP_MARKET');

      await resize();

      const targets = openOrders('TAKE_PROFIT_MARKET');
      const stored = await readExecution(execution.id);
      expect(openOrders('STOP_MARKET')).toEqual([{ algoId: linkedStop?.algoId, quantity: SIZE_BEFORE_ADD, triggerPrice: String(STOP) }]);
      expect(stored.stopLossAlgoId).toBe(linkedStop?.algoId);
      expect(parseFloat(stored.stopLoss ?? '0')).toBe(STOP);
      expect(targets.map(({ quantity }) => quantity)).toEqual([SIZE_AFTER_ADD]);
      expect(stored.takeProfitAlgoId).toBe(targets[0]?.algoId);
    });

    it('keeps the old target and its link on the row when the exchange rejects the new target', async () => {
      const { execution, linkedTarget, resize } = await resizeAfterManualAdd();
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'TAKE_PROFIT_MARKET');

      await resize();

      const stops = openOrders('STOP_MARKET');
      const stored = await readExecution(execution.id);
      expect(openOrders('TAKE_PROFIT_MARKET')).toEqual([{ algoId: linkedTarget?.algoId, quantity: SIZE_BEFORE_ADD, triggerPrice: String(TARGET) }]);
      expect(stored.takeProfitAlgoId).toBe(linkedTarget?.algoId);
      expect(parseFloat(stored.takeProfit ?? '0')).toBe(TARGET);
      expect(stops.map(({ quantity }) => quantity)).toEqual([SIZE_AFTER_ADD]);
      expect(stored.stopLossAlgoId).toBe(stops[0]?.algoId);
    });

    it('leaves unlinked reduce-only orders on the symbol alone when the resize succeeds', async () => {
      const { resize } = await resizeAfterManualAdd();
      const unlinkedStop = placeOnExchange('STOP_MARKET', ADD_OWN_STOP, SIZE_BEFORE_ADD);
      const unlinkedTarget = placeOnExchange('TAKE_PROFIT_MARKET', ADD_OWN_TARGET, SIZE_BEFORE_ADD);

      await resize();

      const stops = openOrders('STOP_MARKET');
      const targets = openOrders('TAKE_PROFIT_MARKET');
      expect(stops.map(({ algoId }) => algoId)).toContain(unlinkedStop.algoId);
      expect(targets.map(({ algoId }) => algoId)).toContain(unlinkedTarget.algoId);
      expect(stops.filter(({ quantity }) => quantity === SIZE_AFTER_ADD)).toHaveLength(1);
      expect(targets.filter(({ quantity }) => quantity === SIZE_AFTER_ADD)).toHaveLength(1);
      expect(stops).toHaveLength(2);
      expect(targets).toHaveLength(2);
    });

    it('leaves unlinked reduce-only orders on the symbol alone when the new stop is rejected', async () => {
      const { linkedStop, resize } = await resizeAfterManualAdd();
      const unlinkedStop = placeOnExchange('STOP_MARKET', ADD_OWN_STOP, SIZE_BEFORE_ADD);
      const unlinkedTarget = placeOnExchange('TAKE_PROFIT_MARKET', ADD_OWN_TARGET, SIZE_BEFORE_ADD);
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'STOP_MARKET');

      await resize();

      expect(openOrders('STOP_MARKET').map(({ algoId }) => algoId)).toEqual([linkedStop?.algoId, unlinkedStop.algoId]);
      expect(openOrders('TAKE_PROFIT_MARKET').map(({ algoId }) => algoId)).toContain(unlinkedTarget.algoId);
    });
  });

  describe('when the add carries a new price for a leg', () => {
    it('submits each leg once at that price and the new size and stores the price as sent', async () => {
      const position = await openProtectedPosition('live', SIZE_AFTER_ADD);

      const outcome = await executeDebouncedSlTpUpdate({
        ctx: userStreamContextFor(position.wallet),
        executionId: position.execution.id,
        walletId: position.wallet.id,
        symbol: SYMBOL,
        legPrices: { stopLoss: ADD_STOP, takeProfit: ADD_TARGET },
      });

      const stored = await readExecution(position.execution.id);
      expect(outcome).toEqual({ executionOpen: true, stopLoss: 'PLACED', takeProfit: 'PLACED', refusals: [] });
      expect(exchange.acceptedSubmissions('STOP_MARKET')).toHaveLength(1);
      expect(exchange.acceptedSubmissions('TAKE_PROFIT_MARKET')).toHaveLength(1);
      expect(openOrders('STOP_MARKET').map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_ADD, ADD_STOP_AS_SENT]]);
      expect(openOrders('TAKE_PROFIT_MARKET').map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_ADD, ADD_TARGET_AS_SENT]]);
      expect(parseFloat(stored.stopLoss ?? '0')).toBe(parseFloat(ADD_STOP_AS_SENT));
      expect(parseFloat(stored.takeProfit ?? '0')).toBe(parseFloat(ADD_TARGET_AS_SENT));
      expect(stored.stopLossAlgoId).toBe(openOrders('STOP_MARKET')[0]?.algoId);
      expect(stored.takeProfitAlgoId).toBe(openOrders('TAKE_PROFIT_MARKET')[0]?.algoId);
    });

    it('creates and links a leg that had no order before the add', async () => {
      const { user } = await createAuthenticatedUser();
      const wallet = await createTestWallet({ userId: user.id, walletType: 'live', apiKey: 'live-key', apiSecret: 'live-secret' });
      const execution = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: SIZE_AFTER_ADD, status: 'open', marketType: 'FUTURES' });

      const outcome = await executeDebouncedSlTpUpdate({
        ctx: userStreamContextFor(wallet),
        executionId: execution.id,
        walletId: wallet.id,
        symbol: SYMBOL,
        legPrices: { stopLoss: ADD_STOP },
      });

      const stops = openOrders('STOP_MARKET');
      const stored = await readExecution(execution.id);
      expect(outcome).toEqual({ executionOpen: true, stopLoss: 'PLACED', takeProfit: 'NOT_REQUESTED', refusals: [] });
      expect(stops.map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_ADD, ADD_STOP_AS_SENT]]);
      expect(stored.stopLossAlgoId).toBe(stops[0]?.algoId);
      expect(stored.stopLossIsAlgo).toBe(true);
      expect(parseFloat(stored.stopLoss ?? '0')).toBe(parseFloat(ADD_STOP_AS_SENT));
      expect(openOrders('TAKE_PROFIT_MARKET')).toEqual([]);
      expect(stored.takeProfit).toBeNull();
    });

    it('keeps the price and the order of the row when the leg with the new price is refused', async () => {
      const position = await openProtectedPosition('live', SIZE_AFTER_ADD);
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'STOP_MARKET');

      const outcome = await executeDebouncedSlTpUpdate({
        ctx: userStreamContextFor(position.wallet),
        executionId: position.execution.id,
        walletId: position.wallet.id,
        symbol: SYMBOL,
        legPrices: { stopLoss: ADD_STOP, takeProfit: ADD_TARGET },
      });

      const stored = await readExecution(position.execution.id);
      expect(outcome).toEqual({ executionOpen: true, stopLoss: 'REFUSED', takeProfit: 'PLACED', refusals: [{ symbol: SYMBOL, leg: 'STOP_LOSS', covered: SIZE_BEFORE_ADD, quantity: position.execution.quantity, reason: EXCHANGE_REJECTION }] });
      expect(openOrders('STOP_MARKET')).toEqual([{ algoId: position.linkedStop?.algoId, quantity: SIZE_BEFORE_ADD, triggerPrice: String(STOP) }]);
      expect(parseFloat(stored.stopLoss ?? '0')).toBe(STOP);
      expect(stored.stopLossAlgoId).toBe(position.linkedStop?.algoId);
      expect(parseFloat(stored.takeProfit ?? '0')).toBe(parseFloat(ADD_TARGET_AS_SENT));
    });

    it('announces the old order of each leg that cannot be cancelled', async () => {
      const position = await openProtectedPosition('live', SIZE_AFTER_ADD);
      const emitNotification = vi.fn();
      socket.service = { emitNotification };
      exchange.rejectCancels(new Error('Network timeout'));

      await executeDebouncedSlTpUpdate({
        ctx: userStreamContextFor(position.wallet),
        executionId: position.execution.id,
        walletId: position.wallet.id,
        symbol: SYMBOL,
      });

      expect(emitNotification.mock.calls.map(([walletId, { message }]) => [walletId, message])).toEqual([
        [position.wallet.id, expect.stringContaining(`the new stop loss is in place, but the old order at ${STOP} (id ${position.linkedStop?.algoId})`)],
        [position.wallet.id, expect.stringContaining(`the new take profit is in place, but the old order at ${TARGET} (id ${position.linkedTarget?.algoId})`)],
      ]);
    });

    it.each([
      ['STOP_LOSS', 'STOP_MARKET', 'TAKE_PROFIT_MARKET'],
      ['TAKE_PROFIT', 'TAKE_PROFIT_MARKET', 'STOP_MARKET'],
    ] as const)('replaces only the %s order when only that leg is sent again', async (leg, replacedType, keptType) => {
      const position = await openProtectedPosition('live', SIZE_AFTER_ADD);
      const keptOrders = openOrders(keptType);

      await executeDebouncedSlTpUpdate({
        ctx: userStreamContextFor(position.wallet),
        executionId: position.execution.id,
        walletId: position.wallet.id,
        symbol: SYMBOL,
        legPrices: {},
        legs: [leg],
      });

      const stored = await readExecution(position.execution.id);
      const [replaced, ...others] = openOrders(replacedType);
      expect(others).toEqual([]);
      expect(replaced?.quantity).toBe(SIZE_AFTER_ADD);
      expect(openOrders(keptType)).toEqual(keptOrders);
      expect([stored.stopLossAlgoId, stored.takeProfitAlgoId].sort()).toEqual([replaced?.algoId, keptOrders[0]?.algoId].sort());
    });

    it('announces the refusal of the exchange and keeps the order and the price of the row', async () => {
      const position = await openProtectedPosition('live', SIZE_AFTER_ADD);
      const ctx = userStreamContextFor(position.wallet);
      const emitNotification = vi.fn();
      socket.service = { emitNotification };
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'STOP_MARKET');
      const scheduler = createProtectionResizeScheduler((executionId, walletId, symbol, legPrices, legs) => executeDebouncedSlTpUpdate({
        ctx,
        executionId,
        walletId,
        symbol,
        legPrices,
        legs,
      }));

      scheduler.schedule(position.execution.id, position.wallet.id, SYMBOL, { sizeIncreased: true, legPrices: { stopLoss: ADD_STOP } });
      await vi.waitFor(() => expect(emitNotification).toHaveBeenCalled(), { timeout: 5000 });
      scheduler.cancelAll();

      const stored = await readExecution(position.execution.id);
      expect(emitNotification.mock.calls).toEqual([[position.wallet.id, {
        type: 'error',
        title: 'Stop loss not resized',
        message: `BTCUSDT: the stop loss still covers 0.003 of the 0.005 position. The app will try again. Reason: ${EXCHANGE_REJECTION}`,
        translation: { key: 'stopNotResized', params: { symbol: SYMBOL, covered: SIZE_BEFORE_ADD, quantity: SIZE_AFTER_ADD, reason: EXCHANGE_REJECTION } },
      }]]);
      expect(openOrders('STOP_MARKET').map(({ algoId }) => algoId)).toEqual([position.linkedStop?.algoId]);
      expect(parseFloat(stored.stopLoss ?? '0')).toBe(STOP);
      expect(openOrders('TAKE_PROFIT_MARKET').map(({ quantity }) => quantity)).toEqual([SIZE_AFTER_ADD]);
    });

    it.each([
      ['the wallet cannot be read', async () => null, 'The wallet could not be read'],
      ['the database fails', async () => { throw new Error('Connection terminated'); }, 'Connection terminated'],
    ])('sends nothing and says that it did not run when %s', async (_cause, getCachedWallet, reason) => {
      const position = await openProtectedPosition('live', SIZE_AFTER_ADD);
      const ctx = { ...userStreamContextFor(position.wallet), getCachedWallet };

      const outcome = await executeDebouncedSlTpUpdate({ ctx, executionId: position.execution.id, walletId: position.wallet.id, symbol: SYMBOL });

      expect(outcome.reasonNotRun).toContain(reason);
      expect(exchange.acceptedSubmissions('STOP_MARKET')).toEqual([]);
    });

    it('ends normally when the wallet cannot be read and the position has nothing to protect', async () => {
      const position = await openProtectedPosition('live', SIZE_AFTER_ADD);
      await getTestDatabase().update(tradeExecutions).set({ stopLoss: null, takeProfit: null, stopLossAlgoId: null, takeProfitAlgoId: null }).where(eq(tradeExecutions.id, position.execution.id));
      const ctx = { ...userStreamContextFor(position.wallet), getCachedWallet: async () => null };

      const outcome = await executeDebouncedSlTpUpdate({ ctx, executionId: position.execution.id, walletId: position.wallet.id, symbol: SYMBOL });

      expect(outcome).toEqual({ executionOpen: true, stopLoss: 'NOT_REQUESTED', takeProfit: 'NOT_REQUESTED', refusals: [] });
    });

    it('sends nothing and says so when the execution is no longer open', async () => {
      const position = await openProtectedPosition('live', SIZE_AFTER_ADD);
      await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, position.execution.id));

      const outcome = await executeDebouncedSlTpUpdate({
        ctx: userStreamContextFor(position.wallet),
        executionId: position.execution.id,
        walletId: position.wallet.id,
        symbol: SYMBOL,
        legPrices: { stopLoss: ADD_STOP },
      });

      expect(outcome).toEqual({ executionOpen: false, stopLoss: 'NOT_REQUESTED', takeProfit: 'NOT_REQUESTED', refusals: [] });
      expect(exchange.acceptedSubmissions('STOP_MARKET')).toEqual([]);
    });
  });

  describe('when a linked order already has the wanted size and price', () => {
    const LEGS = [
      ['stop', 'STOP_MARKET', 'TAKE_PROFIT_MARKET'],
      ['target', 'TAKE_PROFIT_MARKET', 'STOP_MARKET'],
    ] as const;
    const submissions = () => [exchange.acceptedSubmissions('STOP_MARKET').length, exchange.acceptedSubmissions('TAKE_PROFIT_MARKET').length];
    const linkedOrderIds = async (id: string) => {
      const { stopLossAlgoId, takeProfitAlgoId } = await readExecution(id);
      return { STOP_MARKET: stopLossAlgoId, TAKE_PROFIT_MARKET: takeProfitAlgoId };
    };
    const updateRow = (id: string, values: Partial<typeof tradeExecutions.$inferInsert>) =>
      getTestDatabase().update(tradeExecutions).set(values).where(eq(tradeExecutions.id, id));
    const linkOrderOfWantedSize = async (id: string, type: ProtectionType) => {
      const order = placeOnExchange(type, type === 'STOP_MARKET' ? STOP : TARGET, SIZE_AFTER_ADD);
      await updateRow(id, type === 'STOP_MARKET' ? { stopLossAlgoId: order.algoId } : { takeProfitAlgoId: order.algoId });
      return order.algoId;
    };

    it('sends nothing when both legs are as wanted', async () => {
      const { execution, linkedStop, linkedTarget, resize } = await resizeLinkedProtectionTo(SIZE_BEFORE_ADD);

      const outcome = await resize();

      expect(outcome).toEqual({ executionOpen: true, stopLoss: 'PLACED', takeProfit: 'PLACED', refusals: [] });
      expect(exchange.openCountAfterEachRequest('STOP_MARKET')).toEqual([]);
      expect(await linkedOrderIds(execution.id)).toEqual({ STOP_MARKET: linkedStop?.algoId, TAKE_PROFIT_MARKET: linkedTarget?.algoId });
    });

    it.each(LEGS)('leaves the %s alone and replaces only the other leg', async (_leg, keptType, replacedType) => {
      const { execution, resize } = await resizeAfterManualAdd();
      const keptId = await linkOrderOfWantedSize(execution.id, keptType);

      await resize();

      expect(exchange.acceptedSubmissions(keptType)).toEqual([]);
      expect(openOrders(keptType).map(({ algoId }) => algoId)).toContain(keptId);
      expect(openOrders(replacedType).map(({ quantity }) => quantity)).toEqual([SIZE_AFTER_ADD]);
      const linked = await linkedOrderIds(execution.id);
      expect([linked[keptType], linked[replacedType]]).toEqual([keptId, openOrders(replacedType)[0]?.algoId]);
    });

    it('takes a size and a price between two steps as the ones the exchange has', async () => {
      const { execution, resize } = await resizeLinkedProtectionTo(SIZE_BEFORE_ADD);
      await updateRow(execution.id, { quantity: '0.0030004', stopLoss: '95.0004', takeProfit: '119.9996' });

      await resize();

      expect(submissions()).toEqual([0, 0]);
    });

    it('replaces a leg whose size is right and whose price is not', async () => {
      const { execution, wallet } = await resizeLinkedProtectionTo(SIZE_BEFORE_ADD);

      await executeDebouncedSlTpUpdate({
        ctx: userStreamContextFor(wallet),
        executionId: execution.id,
        walletId: wallet.id,
        symbol: SYMBOL,
        legPrices: { stopLoss: ADD_STOP },
      });

      expect(submissions()).toEqual([1, 0]);
      expect(openOrders('STOP_MARKET').map(({ triggerPrice }) => triggerPrice)).toEqual([ADD_STOP_AS_SENT]);
    });

    it('replaces both legs when the open orders cannot be read', async () => {
      const { resize } = await resizeLinkedProtectionTo(SIZE_BEFORE_ADD);
      vi.spyOn(exchange.client, 'getOpenAlgoOrders').mockRejectedValueOnce(new Error('Network timeout'));

      await resize();

      expect(submissions()).toEqual([1, 1]);
      expect([openOrders('STOP_MARKET'), openOrders('TAKE_PROFIT_MARKET')].map((orders) => orders.length)).toEqual([1, 1]);
    });

    it('does not take the equal stop of another entry for the one the row lost', async () => {
      const { execution, linkedStop, resize } = await resizeLinkedProtectionTo(SIZE_BEFORE_ADD);
      const stopOfAnotherEntry = placeOnExchange('STOP_MARKET', STOP, SIZE_BEFORE_ADD);
      await exchange.client.cancelAlgoOrder(linkedStop?.algoId ?? '');

      await resize();

      const stopIds = openOrders('STOP_MARKET').map(({ algoId }) => algoId);
      expect(submissions()).toEqual([1, 0]);
      expect(stopIds).toHaveLength(2);
      expect(stopIds).toContain(stopOfAnotherEntry.algoId);
      expect((await linkedOrderIds(execution.id)).STOP_MARKET).not.toBe(stopOfAnotherEntry.algoId);
    });

    it('replaces a leg that also holds a regular order', async () => {
      const { execution, resize } = await resizeLinkedProtectionTo(SIZE_BEFORE_ADD);
      await updateRow(execution.id, { stopLossOrderId: exchange.placeRegularOrder() });

      await resize();

      expect(submissions()).toEqual([1, 0]);
    });

    it('places no stop for a position that has none', async () => {
      const { execution, linkedStop, resize } = await resizeAfterManualAdd();
      await exchange.client.cancelAlgoOrder(linkedStop?.algoId ?? '');
      await updateRow(execution.id, { stopLoss: null, stopLossAlgoId: null });

      await resize();

      expect(submissions()).toEqual([0, 1]);
      expect(openOrders('STOP_MARKET')).toEqual([]);
    });
  });

  describe('after a partial close leaves a smaller position', () => {
    it('resizes the stop and the target down with both on the exchange at every step', async () => {
      const { execution, resize } = await resizeLinkedProtectionTo(SIZE_AFTER_PARTIAL_CLOSE);

      await resize();

      const stops = openOrders('STOP_MARKET');
      const targets = openOrders('TAKE_PROFIT_MARKET');
      const stored = await readExecution(execution.id);
      expect(fewestOpenDuringRequests('STOP_MARKET')).toBeGreaterThanOrEqual(1);
      expect(fewestOpenDuringRequests('TAKE_PROFIT_MARKET')).toBeGreaterThanOrEqual(1);
      expect(stops.map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_PARTIAL_CLOSE, String(STOP)]]);
      expect(targets.map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_PARTIAL_CLOSE, String(TARGET)]]);
      expect(stored.stopLossAlgoId).toBe(stops[0]?.algoId);
      expect(stored.takeProfitAlgoId).toBe(targets[0]?.algoId);
    });
  });

  describe('after an auto-trading pyramid entry is merged into the position', () => {
    it('never leaves the position without a stop and ends with one stop and one target at the total size', async () => {
      const { execution, pyramid } = await pyramidIntoPosition('live');

      await pyramid();

      const stops = openOrders('STOP_MARKET');
      const targets = openOrders('TAKE_PROFIT_MARKET');
      const stored = await readExecution(execution.id);
      expect(fewestOpenDuringRequests('STOP_MARKET')).toBeGreaterThanOrEqual(1);
      expect(stops.map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_ADD, String(STOP)]]);
      expect(targets.map(({ quantity, triggerPrice }) => [quantity, triggerPrice])).toEqual([[SIZE_AFTER_ADD, String(TARGET)]]);
      expect(parseFloat(stored.quantity)).toBe(parseFloat(SIZE_AFTER_ADD));
      expect(stored.stopLossAlgoId).toBe(stops[0]?.algoId);
      expect(stored.takeProfitAlgoId).toBe(targets[0]?.algoId);
    });

    it('keeps the stop of the position, the stop of the new entry and the link on the row when the full-size stop is rejected', async () => {
      const { execution, linkedStop, addOwnProtection, pyramid } = await pyramidIntoPosition('live');
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'STOP_MARKET');

      await pyramid();

      const stored = await readExecution(execution.id);
      expect(openOrders('STOP_MARKET')).toEqual([
        { algoId: linkedStop?.algoId, quantity: SIZE_BEFORE_ADD, triggerPrice: String(STOP) },
        { algoId: addOwnProtection.stop?.algoId, quantity: String(ADDED_SIZE), triggerPrice: String(ADD_OWN_STOP) },
      ]);
      expect(stored.stopLossAlgoId).toBe(linkedStop?.algoId);
      expect(openOrders('TAKE_PROFIT_MARKET').map(({ quantity }) => quantity)).toEqual([SIZE_AFTER_ADD]);
    });

    it('keeps the target of the position, the target of the new entry and the link on the row when the full-size target is rejected', async () => {
      const { execution, linkedTarget, addOwnProtection, pyramid } = await pyramidIntoPosition('live');
      exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'TAKE_PROFIT_MARKET');

      await pyramid();

      const stored = await readExecution(execution.id);
      expect(openOrders('TAKE_PROFIT_MARKET')).toEqual([
        { algoId: linkedTarget?.algoId, quantity: SIZE_BEFORE_ADD, triggerPrice: String(TARGET) },
        { algoId: addOwnProtection.target?.algoId, quantity: String(ADDED_SIZE), triggerPrice: String(ADD_OWN_TARGET) },
      ]);
      expect(stored.takeProfitAlgoId).toBe(linkedTarget?.algoId);
      expect(openOrders('STOP_MARKET').map(({ quantity }) => quantity)).toEqual([SIZE_AFTER_ADD]);
    });

    it('cancels nothing that rests on the exchange for a spot position', async () => {
      const { positionStop, addOwnStops, pyramid } = await pyramidIntoSpotPosition();

      await pyramid();

      expect(spot.openOrders('STOP_LOSS_LIMIT').map((order) => order.orderId)).toEqual([positionStop.orderId, ...addOwnStops]);
      expect(addOwnStops).toHaveLength(1);
    });

    it('sends nothing to the exchange for a paper position', async () => {
      const { execution, pyramid } = await pyramidIntoPosition('paper');

      await pyramid();

      const stored = await readExecution(execution.id);
      expect(exchange.openCountAfterEachRequest('STOP_MARKET')).toEqual([]);
      expect(exchange.openAlgoOrders('STOP_MARKET')).toEqual([]);
      expect(exchange.openAlgoOrders('TAKE_PROFIT_MARKET')).toEqual([]);
      expect(parseFloat(stored.quantity)).toBe(parseFloat(SIZE_AFTER_ADD));
      expect(parseFloat(stored.stopLoss ?? '0')).toBe(STOP);
    });
  });
});
