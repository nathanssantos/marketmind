import type { ScalpingSignal, TradingSetup } from '@marketmind/types';
import { USDMClient, type WebsocketClient } from 'binance';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, orders, tradeExecutions, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/encryption';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import type { FuturesOrderUpdate } from '../../services/user-stream/types';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createTestUser, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';

const riskAlerts = vi.fn();

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
    validateQuantityAgainstMinQty: async () => ({ isValid: true, minQty: 0.001, minValue: 5 }),
  }),
}));

vi.mock('../../services/websocket', async (importOriginal) => {
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitRiskAlert') return riskAlerts;
      return typeof property === 'string' && property.startsWith('emit') ? () => undefined : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

import '../../services/auto-trading-scheduler';
import { OrderExecutor } from '../../services/auto-trading/execution/order-executor';
import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { logger } from '../../services/logger';
import { positionMonitorService } from '../../services/position-monitor';
import { positionSyncService } from '../../services/position-sync';
import { ExecutionEngine } from '../../services/scalping/execution-engine';
import type { SignalEngine } from '../../services/scalping/signal-engine';
import { automaticEntryOfOrderStored, claimAutomaticEntry, forgetAutomaticEntries } from '../../services/trading/automatic-entry-claims';
import { sendAutomaticEntry } from '../../services/trading/automatic-entry-record';
import { takeTurn } from '../../services/write-op-mutex';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import { WatcherLogBuffer } from '../../services/watcher-batch-logger';

const PRICE = fakeFuturesAccount.MARK_PRICE;
const STOP_LOSS = 49_000;
const TAKE_PROFIT = 55_000;
const HELD_QUANTITY = 0.1;
const STOP_MOVED_BY_HAND = 49_500;
const FIRST_SUBMISSION_OF_THE_RESIZE = 3;
const HELD_PRICE = 48_000;
const EXCHANGE_TIME = 1_700_000_000_000;
const REFUSED_BY_BINANCE = { code: -4120, message: 'Order refused.' };
const TIMED_OUT_ON_BINANCE = { code: -1007, message: 'Timeout waiting for response from backend server.' };
const NO_OPEN_TRADE = "ALTER TABLE trade_executions ADD CONSTRAINT refused_trade CHECK (status <> 'open') NOT VALID";
const NO_CANCELLED_TRADE = "ALTER TABLE trade_executions ADD CONSTRAINT refused_trade CHECK (status <> 'cancelled') NOT VALID";
const NO_ORDER = 'ALTER TABLE orders ADD CONSTRAINT refused_order CHECK (order_id IS NULL) NOT VALID';

const Client = fakeFuturesAccount.Client;

const REPORT_HEAD_START_MS = 500;

const headStartFor = (reports: Array<Promise<void>>): Promise<unknown> =>
  Promise.race([Promise.all(reports), new Promise((resolve) => setTimeout(resolve, REPORT_HEAD_START_MS))]);

const isStop = (type: string): boolean => type === 'STOP_MARKET';

describe('an automatic entry on a live wallet', () => {
  let wallet: Wallet;
  let stream: BinanceFuturesUserStreamService;
  let resizesAsked: Set<string>;
  let setups: number;

  const refuseWrites = async (constraint: string): Promise<void> => {
    await getTestDatabase().execute(sql.raw(constraint));
  };

  const acceptWrites = async (): Promise<void> => {
    await getTestDatabase().execute(sql.raw('ALTER TABLE trade_executions DROP CONSTRAINT IF EXISTS refused_trade'));
    await getTestDatabase().execute(sql.raw('ALTER TABLE orders DROP CONSTRAINT IF EXISTS refused_order'));
  };

  const openWallet = async (walletType: 'live' | 'testnet' | 'paper' = 'live', marketType: 'FUTURES' | 'SPOT' = 'FUTURES'): Promise<void> => {
    const { user } = await createTestUser();
    wallet = await createTestWallet({
      userId: user.id, walletType, marketType, initialBalance: '100000', apiKey: encryptApiKey('key'), apiSecret: encryptApiKey('secret'),
    });
    await getTestDatabase().insert(autoTradingConfig).values({
      id: 'config', userId: user.id, walletId: wallet.id, isEnabled: true, enabledSetupTypes: '[]',
      maxPositionSize: '100', positionSizePercent: '10', leverage: null, tpCalculationMode: 'default',
      useTrendFilter: false, useAdxFilter: false, useChoppinessFilter: false, useVwapFilter: false,
      useStochasticFilter: false, useStochasticRecoveryFilter: false, useMomentumTimingFilter: false,
      useDirectionFilter: false, useBtcCorrelationFilter: false, useMarketRegimeFilter: false, useMtfFilter: false,
      useObvCheckShort: false, pyramidingEnabled: true,
    });
    stream.connections.set(wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: new USDMClient() });
  };

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    forgetAutomaticEntries();
    riskAlerts.mockClear();
    setups = 0;
    resizesAsked = new Set();
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation((executionId) => {
      resizesAsked.add(executionId);
    });
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(PRICE);
    await openWallet();
  });

  afterEach(async () => {
    await acceptWrites();
    stream.stop();
    vi.restoreAllMocks();
  });

  const newExecutor = (): OrderExecutor =>
    new OrderExecutor({
      getBtcKlines: async () => [],
      getHtfKlines: async () => [],
      getCachedFundingRate: async () => null,
      getCachedConfig: async () => (await getTestDatabase().select().from(autoTradingConfig))[0] ?? null,
      getWatcherStatus: () => ({ active: true, watchers: 0 }),
    } as unknown as ConstructorParameters<typeof OrderExecutor>[0]);

  const enterFromWatcher = async ({ executor = newExecutor(), takeProfit = TAKE_PROFIT as number | null, type = '' } = {}): Promise<void> => {
    setups += 1;
    const marketType = wallet.marketType ?? 'FUTURES';
    const watcher = {
      walletId: wallet.id, userId: wallet.userId, symbol: SYMBOL, interval: '1h', marketType, exchange: 'BINANCE',
      enabledStrategies: [], isManual: false, lastProcessedTime: 0,
    } as unknown as ActiveWatcher;
    const setup = {
      type: type || `setup-${setups}`, direction: 'LONG', entryPrice: PRICE, stopLoss: STOP_LOSS, takeProfit: takeProfit ?? undefined, confidence: 80, riskRewardRatio: 5,
    } as TradingSetup;
    await executor.executeSetupSafe(watcher, setup, [], [], new WatcherLogBuffer('watcher', SYMBOL, '1h', marketType));
  };

  const newEngine = (): ExecutionEngine =>
    new ExecutionEngine(
      {
        walletId: wallet.id, userId: wallet.userId, executionMode: 'MARKET', positionSizePercent: 1, leverage: 10,
        marginType: 'CROSSED', maxConcurrentPositions: 3, microTrailingTicks: 2,
      },
      { recordTrade: () => undefined } as unknown as SignalEngine,
    );

  const enterFromScalping = async (engine: ExecutionEngine = newEngine()): Promise<void> => {
    setups += 1;
    await engine.executeSignal({
      id: `signal-${setups}`, symbol: SYMBOL, strategy: 'imbalance', direction: 'LONG', entryPrice: PRICE,
      stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT, confidence: 80, timestamp: EXCHANGE_TIME,
    } as ScalpingSignal);
  };

  const holdAutomaticPosition = async (): Promise<void> => {
    const account = new Client();
    const protection = { symbol: SYMBOL, side: 'SELL' as const, quantity: String(HELD_QUANTITY), reduceOnly: 'true' };
    const stop = await account.submitNewAlgoOrder({ ...protection, type: 'STOP_MARKET', triggerPrice: String(STOP_LOSS) });
    const target = await account.submitNewAlgoOrder({ ...protection, type: 'TAKE_PROFIT_MARKET', triggerPrice: String(TAKE_PROFIT) });
    fakeFuturesAccount.hold(HELD_QUANTITY, HELD_PRICE);
    await getTestDatabase().insert(tradeExecutions).values({
      id: 'held', userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', status: 'open', setupType: 'first',
      marketType: 'FUTURES', entryPrice: String(HELD_PRICE), quantity: String(HELD_QUANTITY), openedAt: new Date(), entryFee: '1',
      stopLoss: String(STOP_LOSS), takeProfit: String(TAKE_PROFIT),
      stopLossAlgoId: String(stop.algoId), stopLossIsAlgo: true, takeProfitAlgoId: String(target.algoId), takeProfitIsAlgo: true,
    });
  };

  const reportOfLastOrder = async (partOfIt = 1): Promise<FuturesOrderUpdate> => {
    const row = await new Client().getOrder({ orderId: Number(fakeFuturesAccount.lastOrderId()) });
    const executed = String(parseFloat(row.executedQty) * partOfIt);
    return {
      e: 'ORDER_TRADE_UPDATE', E: EXCHANGE_TIME, T: EXCHANGE_TIME,
      o: {
        s: SYMBOL, c: row.clientOrderId, S: row.side, o: row.type, f: 'GTC', q: row.origQty, p: row.price, ap: row.avgPrice, sp: '0',
        x: 'TRADE', X: partOfIt === 1 ? 'FILLED' : 'PARTIALLY_FILLED', i: row.orderId, l: executed, z: executed, L: row.avgPrice,
        n: '2', N: 'USDT', T: EXCHANGE_TIME, t: 1, rp: '0', ps: 'BOTH',
      },
    };
  };

  const report = (event: FuturesOrderUpdate): Promise<void> => handleOrderUpdate(stream, wallet.id, event);

  const runTheResizesAskedFor = async (): Promise<void> => {
    for (const executionId of resizesAsked) await executeDebouncedSlTpUpdate(stream, executionId, wallet.id, SYMBOL);
  };

  const whenAnEntryIsAccepted = (action: () => Promise<void>): void => {
    const submit = Client.prototype.submitNewOrder;
    vi.spyOn(Client.prototype, 'submitNewOrder').mockImplementationOnce(async function (this: InstanceType<typeof Client>, request) {
      const answer = await submit.call(this, request);
      await action();
      return answer;
    });
  };

  const refuseProtection = (isRefused: (type: string) => boolean): void => {
    const submit = Client.prototype.submitNewAlgoOrder;
    vi.spyOn(Client.prototype, 'submitNewAlgoOrder').mockImplementation(async function (this: InstanceType<typeof Client>, request) {
      if (isRefused(request.type)) throw REFUSED_BY_BINANCE;
      return submit.call(this, request);
    });
  };

  const refuseCloses = (): void => {
    const submit = Client.prototype.submitNewOrder;
    vi.spyOn(Client.prototype, 'submitNewOrder').mockImplementation(async function (this: InstanceType<typeof Client>, request) {
      if (request.side === 'SELL') throw REFUSED_BY_BINANCE;
      return submit.call(this, request);
    });
  };

  const tradesWith = (status: 'open' | 'pending' | 'cancelled') =>
    getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, status)));

  const storedOrderIds = async (): Promise<string[]> =>
    (await getTestDatabase().select().from(orders).where(eq(orders.walletId, wallet.id))).map(({ orderId }) => orderId);

  const expectOneProtectedTrade = async () => {
    const open = await tradesWith('open');
    const quantity = fakeFuturesAccount.positionQuantity();
    expect(open.map((trade) => parseFloat(trade.quantity))).toEqual([quantity]);
    expect(await tradesWith('pending')).toEqual([]);
    expect(fakeFuturesAccount.workingProtection()).toEqual([['STOP_MARKET', STOP_LOSS, quantity], ['TAKE_PROFIT_MARKET', TAKE_PROFIT, quantity]]);
    expect([open[0]!.stopLossAlgoId, open[0]!.takeProfitAlgoId].sort()).toEqual(fakeFuturesAccount.workingAlgoIds().sort());
    return open[0]!;
  };

  const sentEntries = (): number => vi.mocked(Client.prototype.submitNewOrder).mock.calls.length;

  const countEntries = (): void => {
    vi.spyOn(Client.prototype, 'submitNewOrder');
  };

  const REFUSAL = { symbol: SYMBOL, side: 'LONG', reason: REFUSED_BY_BINANCE.message };

  const closedNotice = () =>
    expect.objectContaining({
      level: 'warning',
      translation: { key: 'entryClosedWithoutStop', params: { ...REFUSAL, exitPrice: String(PRICE) } },
    });

  const unprotectedNotice = (positionId: string) =>
    expect.objectContaining({ level: 'critical', positionId, translation: { key: 'positionUnprotected', params: REFUSAL } });

  const alertsOfType = (type: string) => riskAlerts.mock.calls.filter(([, alert]) => alert.type === type).map(([, alert]) => alert);

  const ENTRIES: Array<[string, { prepare: () => Promise<void>; enter: () => Promise<void> }]> = [
    ['the first entry of a watcher', { prepare: async () => undefined, enter: () => enterFromWatcher() }],
    ['an add of a watcher', { prepare: holdAutomaticPosition, enter: () => enterFromWatcher() }],
    ['a scalping entry', { prepare: async () => undefined, enter: () => enterFromScalping() }],
  ];

  describe('the resize after an add of a watcher', () => {
    const duringTheResize = (change: () => Promise<unknown>): void => {
      let submissions = 0;
      fakeFuturesAccount.beforeEachAlgoSubmission(async () => {
        submissions += 1;
        if (submissions === FIRST_SUBMISSION_OF_THE_RESIZE) await change();
      });
    };

    it('leaves a stop that was moved by hand meanwhile as the only stop', async () => {
      await holdAutomaticPosition();
      const [held] = await tradesWith('open');
      let movedByHand = '';
      duringTheResize(async () => {
        const account = new Client();
        await account.cancelAlgoOrder({ algoId: Number(held!.stopLossAlgoId) });
        fakeFuturesAccount.beforeEachAlgoSubmission(async () => undefined);
        const stop = await account.submitNewAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', quantity: String(HELD_QUANTITY), triggerPrice: String(STOP_MOVED_BY_HAND), reduceOnly: 'true' });
        movedByHand = String(stop.algoId);
        await getTestDatabase().update(tradeExecutions).set({ stopLoss: String(STOP_MOVED_BY_HAND), stopLossAlgoId: movedByHand }).where(eq(tradeExecutions.id, held!.id));
      });

      await enterFromWatcher();

      const [trade] = await tradesWith('open');
      expect(trade?.stopLossAlgoId).toBe(movedByHand);
      expect(fakeFuturesAccount.workingProtection().filter(([type]) => isStop(type))).toEqual([['STOP_MARKET', STOP_MOVED_BY_HAND, HELD_QUANTITY]]);
      expect(fakeFuturesAccount.workingAlgoIds().sort()).toEqual([movedByHand, trade?.takeProfitAlgoId].sort());
    });

    it('leaves no order of its own when the position closes meanwhile', async () => {
      await holdAutomaticPosition();
      const [held] = await tradesWith('open');
      duringTheResize(() => getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, held!.id)));

      await enterFromWatcher();

      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([held!.takeProfitAlgoId]);
    });
  });

  describe.each(ENTRIES)('%s', (_name, { prepare, enter }) => {
    it('stores the order and one protected trade', async () => {
      await prepare();

      await enter();

      await expectOneProtectedTrade();
      expect(await storedOrderIds()).toEqual([fakeFuturesAccount.lastOrderId()]);
      expect(riskAlerts).not.toHaveBeenCalled();
    });

    it('accepts an order row that a sync stored first', async () => {
      const loggedErrors = vi.spyOn(logger, 'error');
      await prepare();
      whenAnEntryIsAccepted(async () => {
        await getTestDatabase().insert(orders).values({
          orderId: fakeFuturesAccount.lastOrderId(), userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', status: 'FILLED',
          price: '0', origQty: '1', executedQty: '1', time: EXCHANGE_TIME, updateTime: EXCHANGE_TIME, marketType: 'FUTURES',
        });
      });

      await enter();

      await expectOneProtectedTrade();
      expect(await storedOrderIds()).toHaveLength(1);
      expect(riskAlerts).not.toHaveBeenCalled();
      expect(loggedErrors).not.toHaveBeenCalled();
    });

    it('stays one trade with one stop when Binance reports the fill before the app has the answer', async () => {
      await prepare();
      const reports: Array<Promise<void>> = [];
      whenAnEntryIsAccepted(async () => {
        reports.push(report(await reportOfLastOrder(0.5)), report(await reportOfLastOrder()));
        await headStartFor(reports);
      });

      await enter();
      await Promise.all(reports);
      await runTheResizesAskedFor();

      expect(reports).toHaveLength(2);
      await expectOneProtectedTrade();
    });

    it('stays one trade with one stop when the fill is reported while its protection is placed', async () => {
      await prepare();
      const reports: Array<Promise<void>> = [];
      let isReported = false;
      fakeFuturesAccount.beforeEachAlgoSubmission(async () => {
        if (isReported) return;
        isReported = true;
        reports.push(report(await reportOfLastOrder()));
        await headStartFor(reports);
      });

      await enter();
      await Promise.all(reports);
      await runTheResizesAskedFor();

      expect(reports).toHaveLength(1);
      await expectOneProtectedTrade();
    });

    it('stays one trade with one stop when the fill is reported after the trade is stored', async () => {
      await prepare();

      await enter();
      await report(await reportOfLastOrder());
      await runTheResizesAskedFor();

      await expectOneProtectedTrade();
    });

    it('is not taken for an unknown position by a sync that runs meanwhile', async () => {
      await prepare();
      let syncs = 0;
      fakeFuturesAccount.beforeEachAlgoSubmission(async () => {
        if (syncs > 0) return;
        syncs += 1;
        await positionSyncService.syncWallet(wallet);
      });

      await enter();

      expect(syncs).toBe(1);
      expect(await tradesWith('open')).toHaveLength(1);
      expect(alertsOfType('UNKNOWN_POSITION')).toEqual([]);
    });

    it('that cannot be stored keeps its stop, tells the owner once and lets no other entry out', async () => {
      await prepare();
      const openBefore = await tradesWith('open');
      await refuseWrites(NO_OPEN_TRADE);

      await enter();
      await acceptWrites();

      const quantity = fakeFuturesAccount.positionQuantity();
      expect(fakeFuturesAccount.workingProtection().filter(([type]) => isStop(type)).reduce((total, [, , covered]) => total + covered, 0)).toBeCloseTo(quantity, 8);
      expect(alertsOfType('ENTRY_PROTECTION_FAILED')).toEqual([
        expect.objectContaining({ level: 'critical', symbol: SYMBOL, translation: { key: 'entryNotSaved', params: { symbol: SYMBOL, quantity: expect.any(String) } } }),
      ]);
      expect(JSON.stringify(riskAlerts.mock.calls)).not.toMatch(/insert into|constraint|update "/i);
      expect(await tradesWith('open')).toEqual(openBefore);

      countEntries();
      await enterFromWatcher();
      await enterFromScalping();
      forgetAutomaticEntries();
      await enterFromWatcher();
      await enterFromScalping();
      expect(sentEntries()).toBe(0);

      await report(await reportOfLastOrder());
      expect((await tradesWith('open')).map((trade) => parseFloat(trade.quantity))).toEqual([quantity]);
    });

    it('whose order cannot be stored keeps its stop and tells the owner', async () => {
      await prepare();
      await refuseWrites(NO_ORDER);

      await enter();

      expect(fakeFuturesAccount.workingProtection().some(([type]) => isStop(type))).toBe(true);
      expect(alertsOfType('ENTRY_PROTECTION_FAILED')).toHaveLength(1);
    });

    it('is not sent when the open trades do not add up to the position on Binance', async () => {
      await prepare();
      fakeFuturesAccount.hold(HELD_QUANTITY * 3, HELD_PRICE);
      countEntries();

      await enter();

      expect(sentEntries()).toBe(0);
      expect(riskAlerts).not.toHaveBeenCalled();
    });

    it('is not sent when the position on Binance cannot be read', async () => {
      await prepare();
      vi.spyOn(Client.prototype, 'getPositionsV3').mockRejectedValue(TIMED_OUT_ON_BINANCE);
      countEntries();

      await enter();

      expect(sentEntries()).toBe(0);
    });

    it('with an unknown outcome closes the symbol to other entries', async () => {
      await prepare();
      vi.spyOn(Client.prototype, 'submitNewOrder').mockRejectedValue(TIMED_OUT_ON_BINANCE);

      await enter();
      const sentBefore = sentEntries();
      await enterFromWatcher();
      await enterFromScalping();

      expect(sentBefore).toBe(1);
      expect(sentEntries()).toBe(1);
    });

    it('refused by Binance leaves the symbol open to the next one', async () => {
      await prepare();
      vi.spyOn(Client.prototype, 'submitNewOrder').mockRejectedValueOnce({ code: -2019, message: 'Margin is insufficient.' });

      await enter();
      await enter();

      await expectOneProtectedTrade();
    });
  });

  describe('that was sent and not stored', () => {
    const NO_ENTRY_BEING_SENT = "ALTER TABLE trade_executions ADD CONSTRAINT refused_trade CHECK (status <> 'submitting') NOT VALID";

    const entriesBeingSent = () => getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.status, 'submitting'));

    const loseTheAnswerOfAnEntry = async (): Promise<void> => {
      fakeFuturesAccount.planMarketOrders({ lostAnswer: Object.assign(new Error(TIMED_OUT_ON_BINANCE.message), TIMED_OUT_ON_BINANCE) });
      const lookup = vi.spyOn(Client.prototype, 'getOrder').mockRejectedValue(TIMED_OUT_ON_BINANCE);
      await enterFromWatcher({ type: 'lost' });
      lookup.mockRestore();
      expect(fakeFuturesAccount.positionQuantity()).toBeGreaterThan(0);
      expect(await tradesWith('open')).toEqual([]);
    };

    const expectTheTradeOfTheRobot = async (): Promise<void> => {
      const trade = await expectOneProtectedTrade();
      expect(trade).toMatchObject({
        setupType: 'lost', entryInterval: '1h', exitSource: null, entryOrderId: fakeFuturesAccount.lastOrderId(),
        stopLoss: STOP_LOSS.toFixed(8), originalStopLoss: STOP_LOSS.toFixed(8), takeProfit: TAKE_PROFIT.toFixed(8),
      });
      expect(alertsOfType('UNKNOWN_POSITION')).toEqual([]);
      expect(await entriesBeingSent()).toEqual([]);
    };

    it('is recognised and protected by the position sync', async () => {
      await loseTheAnswerOfAnEntry();

      await positionSyncService.syncWallet(wallet);

      await expectTheTradeOfTheRobot();
    });

    it('is recognised and protected when its fill is reported', async () => {
      await loseTheAnswerOfAnEntry();

      await report(await reportOfLastOrder());

      await expectTheTradeOfTheRobot();
    });

    it('keeps the protection it already has', async () => {
      await refuseWrites(NO_OPEN_TRADE);
      await enterFromWatcher({ type: 'lost' });
      await acceptWrites();
      const placed = fakeFuturesAccount.workingAlgoIds();
      expect(placed).toHaveLength(2);

      await positionSyncService.syncWallet(wallet);

      await expectTheTradeOfTheRobot();
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual(placed);
    });

    it('waits for the next sync while the order that opened the position cannot be read', async () => {
      await loseTheAnswerOfAnEntry();
      vi.spyOn(Client.prototype, 'getAccountTrades').mockRejectedValueOnce(TIMED_OUT_ON_BINANCE);

      await positionSyncService.syncWallet(wallet);
      expect(await tradesWith('open')).toEqual([]);

      await positionSyncService.syncWallet(wallet);
      await expectTheTradeOfTheRobot();
    });

    it('keeps its stop for the monitor and tells the owner when the price is already past it', async () => {
      await loseTheAnswerOfAnEntry();
      const passedStop = PRICE + 100;
      await getTestDatabase().update(tradeExecutions).set({ stopLoss: String(passedStop) }).where(eq(tradeExecutions.status, 'submitting'));

      await positionSyncService.syncWallet(wallet);

      expect(await tradesWith('open')).toEqual([expect.objectContaining({ stopLoss: passedStop.toFixed(8), stopLossAlgoId: null })]);
      expect(alertsOfType('ENTRY_PROTECTION_FAILED')).toHaveLength(1);
    });

    it('does not lend its stop to a position opened by hand', async () => {
      vi.spyOn(Client.prototype, 'submitNewOrder').mockRejectedValueOnce(TIMED_OUT_ON_BINANCE);
      await enterFromWatcher({ type: 'lost' });
      const [intended] = await entriesBeingSent();
      await new Client().submitNewOrder({ symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: Number(intended!.quantity), newClientOrderId: 'by-hand' });

      await positionSyncService.syncWallet(wallet);

      expect(await tradesWith('open')).toEqual([expect.objectContaining({ setupType: null, stopLoss: null, takeProfit: null, exitSource: 'MANUAL' })]);
      expect(fakeFuturesAccount.workingProtection()).toEqual([]);
      expect(alertsOfType('UNKNOWN_POSITION')).toHaveLength(1);
    });

    it('is not sent when its stop and target cannot be stored first', async () => {
      await refuseWrites(NO_ENTRY_BEING_SENT);
      countEntries();

      await enterFromWatcher();

      expect(sentEntries()).toBe(0);
    });

    it.each([
      ['is stored', () => undefined],
      ['is refused by Binance', () => void vi.spyOn(Client.prototype, 'submitNewOrder').mockRejectedValueOnce(REFUSED_BY_BINANCE)],
      ['fills nothing', () => fakeFuturesAccount.planMarketOrders({ fills: 0, leaves: 'EXPIRED' })],
      ['is closed because its stop is refused', () => refuseProtection(isStop)],
    ])('leaves nothing to recognise once an entry %s', async (_end, prepare) => {
      prepare();

      await enterFromWatcher();

      expect(await entriesBeingSent()).toEqual([]);
    });
  });

  describe('whose price moved since the signal', () => {
    const PRICE_WITH_REWARD_OF_LESS_THAN_THE_RISK = 52_500;

    it.each([
      ['the stop is already passed', STOP_LOSS - 1, TAKE_PROFIT],
      ['the stop is already passed, without a target', STOP_LOSS - 1, null],
      ['the reward no longer pays the risk', PRICE_WITH_REWARD_OF_LESS_THAN_THE_RISK, TAKE_PROFIT],
      ['the target is already passed', TAKE_PROFIT + 1, TAKE_PROFIT],
    ])('is not sent when %s', async (_name, price, takeProfit) => {
      vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(price);
      countEntries();

      await enterFromWatcher({ takeProfit });

      expect(sentEntries()).toBe(0);
      expect(await tradesWith('open')).toEqual([]);
    });

    it('is not sent when the current price cannot be read', async () => {
      vi.spyOn(positionMonitorService, 'getCurrentPrice').mockRejectedValue(TIMED_OUT_ON_BINANCE);
      countEntries();

      await enterFromWatcher();

      expect(sentEntries()).toBe(0);
    });

    it('is sent by the same strategy as soon as the price allows it', async () => {
      vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValueOnce(STOP_LOSS - 1);

      await enterFromWatcher({ type: 'patient' });
      await enterFromWatcher({ type: 'patient' });

      await expectOneProtectedTrade();
    });
  });

  describe('that failed', () => {
    const CANDLE_MS = 60 * 60 * 1000;
    const refuse = <M extends 'submitNewOrder' | 'setMarginType'>(method: M) =>
      vi.spyOn(Client.prototype, method).mockRejectedValueOnce(REFUSED_BY_BINANCE);
    const FAILURES: Array<[string, () => void]> = [
      ['because its stop was refused', () => refuseProtection(isStop)],
      ['because its stop was refused, without a target', () => refuseProtection(isStop)],
      ['because the order was refused', () => void refuse('submitNewOrder')],
      ['because the margin type was refused', () => void refuse('setMarginType')],
      ['because nothing filled', () => fakeFuturesAccount.planMarketOrders({ fills: 0, leaves: 'EXPIRED' })],
    ];

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true, advanceTimeDelta: 500, now: new Date('2026-05-06T10:00:01Z') });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each(FAILURES)('%s is not repeated by the same strategy on the next candle', async (name, fail) => {
      const type = 'repeated';
      const takeProfit = name.includes('without') ? null : TAKE_PROFIT;
      fail();
      await enterFromWatcher({ type, takeProfit });
      expect(await tradesWith('open')).toEqual([]);
      fakeFuturesAccount.beforeEachAlgoSubmission(async () => undefined);
      vi.restoreAllMocks();
      vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(PRICE);

      vi.setSystemTime(Date.now() + CANDLE_MS);
      await enterFromWatcher({ type });
      expect(await tradesWith('open')).toEqual([]);

      vi.setSystemTime(Date.now() + CANDLE_MS);
      await enterFromWatcher({ type });
      expect(await tradesWith('open')).toHaveLength(1);
    });
  });

  describe('two at the same time', () => {
    it('from two setups of one symbol send one order', async () => {
      countEntries();
      const executor = newExecutor();

      await Promise.all([enterFromWatcher({ executor }), enterFromWatcher({ executor })]);

      expect(sentEntries()).toBe(1);
      await expectOneProtectedTrade();
    });

    it('from a watcher and from scalping send one order', async () => {
      countEntries();

      await Promise.all([enterFromScalping(), enterFromWatcher()]);

      expect(sentEntries()).toBe(1);
      await expectOneProtectedTrade();
    });

    it('are both possible one after the other', async () => {
      await enterFromWatcher();
      const release = claimAutomaticEntry({ walletId: wallet.id, symbol: SYMBOL });

      expect(release).not.toBeNull();
      release?.();
    });
  });

  it('does not hold the fill of the stop while an add is being sent', async () => {
    await holdAutomaticPosition();
    let handledBeforeTheAnswer = false;
    whenAnEntryIsAccepted(async () => {
      const event = await reportOfLastOrder();
      await report({ ...event, o: { ...event.o, S: 'SELL', i: 1, X: 'CANCELED', x: 'CANCELED' } });
      handledBeforeTheAnswer = true;
    });

    await enterFromWatcher();

    expect(handledBeforeTheAnswer).toBe(true);
    await expectOneProtectedTrade();
  });

  it('does not hold any order report after its send failed, even before the entry ends', async () => {
    const target = { walletId: wallet.id, symbol: SYMBOL };
    const release = claimAutomaticEntry(target);
    const sending = sendAutomaticEntry({ wallet, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', turn: takeTurn(), send: () => Promise.reject(new Error('refused')) });
    const isHeld = automaticEntryOfOrderStored({ ...target, orderId: '1', side: 'BUY' }).then(() => false);

    await expect(sending).rejects.toThrow('refused');

    expect(await Promise.race([isHeld, new Promise((resolve) => setTimeout(() => resolve(true), REPORT_HEAD_START_MS))])).toBe(false);
    release?.();
  });

  it('counts a further part of its order after the first part was stored', async () => {
    await enterFromWatcher();
    const stored = fakeFuturesAccount.positionQuantity();
    fakeFuturesAccount.hold(stored * 2, PRICE);
    const event = await reportOfLastOrder();

    await report({ ...event, o: { ...event.o, q: String(stored * 2), z: String(stored * 2), l: String(stored) } });
    await positionSyncService.syncWallet(wallet);

    expect((await tradesWith('open')).map((trade) => parseFloat(trade.quantity))).toEqual([stored * 2]);
  });

  describe('whose stop is refused', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 500 });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('is closed and stays closed when its fill is reported late', async () => {
      refuseProtection(isStop);

      await enterFromWatcher();
      expect(fakeFuturesAccount.positionQuantity()).toBe(0);
      const [entryOrderId] = await storedOrderIds();
      const event = await reportOfLastOrder();
      await report({ ...event, o: { ...event.o, S: 'BUY', i: Number(entryOrderId) } });

      expect(await tradesWith('open')).toEqual([]);
      expect(await tradesWith('cancelled')).toEqual([expect.objectContaining({ entryOrderId })]);
      expect(alertsOfType('UNPROTECTED_POSITION')).toEqual([]);
      expect(alertsOfType('ORDER_REJECTED')).toEqual([closedNotice()]);
    });

    it('is closed with the same notice when it had no target', async () => {
      refuseProtection(isStop);

      await enterFromWatcher({ takeProfit: null });

      expect(fakeFuturesAccount.positionQuantity()).toBe(0);
      expect(alertsOfType('ORDER_REJECTED')).toEqual([closedNotice()]);
    });

    it('opens what filled after the close when a later report says more was executed', async () => {
      refuseProtection(isStop);
      await enterFromWatcher();
      const [closed] = await tradesWith('cancelled');
      const event = await reportOfLastOrder();
      const executed = String(parseFloat(closed!.quantity) + HELD_QUANTITY);

      await report({ ...event, o: { ...event.o, S: 'BUY', i: Number(closed!.entryOrderId), z: executed } });

      expect(await tradesWith('open')).toHaveLength(1);
    });

    it('is not called unprotected when only the row of the closed entry cannot be stored', async () => {
      refuseProtection(isStop);
      await refuseWrites(NO_CANCELLED_TRADE);

      await enterFromWatcher();

      expect(fakeFuturesAccount.positionQuantity()).toBe(0);
      expect(alertsOfType('UNPROTECTED_POSITION')).toEqual([]);
      expect(alertsOfType('ORDER_REJECTED')).toEqual([closedNotice()]);
      expect(await tradesWith('open')).toEqual([]);
    });

    it('is called unprotected and kept open when the close is refused too', async () => {
      refuseProtection(isStop);
      refuseCloses();

      await enterFromWatcher();

      const [open] = await tradesWith('open');
      expect(alertsOfType('UNPROTECTED_POSITION')).toEqual([unprotectedNotice(open!.id)]);
      expect((await tradesWith('open')).map((trade) => parseFloat(trade.quantity))).toEqual([fakeFuturesAccount.positionQuantity()]);
    });
  });

  it('whose target alone is refused says why', async () => {
    refuseProtection((type) => !isStop(type));

    await enterFromWatcher();

    expect(alertsOfType('ORDER_REJECTED')).toEqual([expect.objectContaining({ translation: { key: 'targetNotPlaced', params: REFUSAL } })]);
  });

  describe('of scalping whose stop and target are refused', () => {
    it('is closed and stays closed when its fill is reported late', async () => {
      refuseProtection(() => true);

      await enterFromScalping();
      expect(fakeFuturesAccount.positionQuantity()).toBe(0);
      const [entryOrderId] = await storedOrderIds();
      const event = await reportOfLastOrder();
      await report({ ...event, o: { ...event.o, S: 'BUY', i: Number(entryOrderId) } });

      expect(await tradesWith('open')).toEqual([]);
      expect(await tradesWith('pending')).toEqual([]);
      expect(alertsOfType('UNPROTECTED_POSITION')).toEqual([]);
    });

    it('stays stored and is called unprotected when the close is refused too', async () => {
      refuseProtection(() => true);
      refuseCloses();
      const engine = newEngine();

      await enterFromScalping(engine);

      const quantity = fakeFuturesAccount.positionQuantity();
      expect(quantity).toBeGreaterThan(0);
      expect((await tradesWith('open')).map((trade) => parseFloat(trade.quantity))).toEqual([quantity]);
      expect(engine.hasActivePosition(SYMBOL)).toBe(true);
      const [open] = await tradesWith('open');
      expect(alertsOfType('UNPROTECTED_POSITION')).toEqual([unprotectedNotice(open!.id)]);
      expect(alertsOfType('ORDER_REJECTED')).toEqual([]);
    });
  });

  describe('of scalping whose stop alone is refused', () => {
    it('stays open with its target and gives one notice, after the trade is stored as open', async () => {
      refuseProtection(isStop);
      const statusesAtTheNotice: Array<Promise<Array<string | null>>> = [];
      riskAlerts.mockImplementation(() => {
        statusesAtTheNotice.push(getTestDatabase().select().from(tradeExecutions).then((rows) => rows.map(({ status }) => status)));
      });

      await enterFromScalping();

      const [open] = await tradesWith('open');
      expect(fakeFuturesAccount.positionQuantity()).toBeGreaterThan(0);
      expect(parseFloat(open!.quantity)).toBe(fakeFuturesAccount.positionQuantity());
      expect(open!.stopLossAlgoId).toBeNull();
      const openAlgoOrders = await new Client().getOpenAlgoOrders();
      expect(openAlgoOrders.map(({ algoId }) => String(algoId))).toEqual([open!.takeProfitAlgoId]);
      expect(riskAlerts.mock.calls.map(([, alert]) => alert)).toEqual([
        expect.objectContaining({
          type: 'ENTRY_PROTECTION_FAILED',
          level: 'critical',
          positionId: open!.id,
          message: `Stop loss was not placed: ${REFUSED_BY_BINANCE.message}`,
        }),
      ]);
      expect(await Promise.all(statusesAtTheNotice)).toEqual([['open']]);
      riskAlerts.mockReset();
    });
  });

  describe('on spot', () => {
    beforeEach(async () => {
      await cleanupTables();
      await openWallet('testnet', 'SPOT');
    });

    it('stores the order and the trade', async () => {
      await enterFromWatcher({ takeProfit: null });

      const [trade, ...others] = await tradesWith('open');
      expect(others).toEqual([]);
      expect(await storedOrderIds()).toEqual([trade!.entryOrderId]);
    });

    it('closes the symbol until a restart when the trade cannot be stored', async () => {
      await refuseWrites(NO_OPEN_TRADE);
      await enterFromWatcher({ takeProfit: null });
      await acceptWrites();
      expect(alertsOfType('ENTRY_PROTECTION_FAILED')).toHaveLength(1);
      countEntries();

      await enterFromWatcher({ takeProfit: null });
      expect(sentEntries()).toBe(0);

      forgetAutomaticEntries();
      await enterFromWatcher({ takeProfit: null });
      expect(sentEntries()).toBeGreaterThan(0);
    });
  });

  it('on a paper wallet goes on as before, for the first entry and the add', async () => {
    await cleanupTables();
    await openWallet('paper');
    countEntries();

    await enterFromWatcher();
    const [first] = await tradesWith('open');
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(PRICE);
    await getTestDatabase().update(tradeExecutions).set({ entryPrice: String(HELD_PRICE), lastEntryPrice: String(HELD_PRICE) });
    await enterFromWatcher();

    const open = await tradesWith('open');
    expect(open).toHaveLength(1);
    expect(parseFloat(open[0]!.quantity)).toBeGreaterThan(parseFloat(first!.quantity));
    expect(sentEntries()).toBe(0);
    expect(await storedOrderIds()).toEqual([]);
  });
});
