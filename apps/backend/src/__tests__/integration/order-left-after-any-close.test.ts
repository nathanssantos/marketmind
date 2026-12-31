import type { AppNotificationPayload } from '@marketmind/types';
import { USDMClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';

const notices = vi.hoisted(() => [] as AppNotificationPayload[]);

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', () => {
  const emitNotification = (_walletId: string, notice: AppNotificationPayload): void => {
    notices.push(notice);
  };
  const ignoreEmission = (): void => {};
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitNotification') return emitNotification;
      return typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined;
    },
  });
  return { getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService as stream } from '../../services/binance/binance-futures-user-stream';
import { positionMonitorService } from '../../services/position-monitor';
import { PositionSyncService } from '../../services/position-sync/position-sync';
import { runStartupAudit } from '../../services/startup-audit';
import { generateFuturesClientOrderId } from '../../services/trading/submit-outcome-recovery';
import { cancelPendingEntryOrders } from '../../services/user-stream/cancel-pending-entries';

const SYMBOL = 'BTCUSDT';
const QUANTITY = 0.01;
const OTHER_QUANTITY = 0.02;
const STOP_PRICE = 49_000;
const TARGET_PRICE = 53_000;
const ENTRY_TRIGGER_PRICE = 51_000;
const HAND_PLACED_PRICE = 45_000;
const HAND_PLACED = 'web_by_hand';
const ONE_HOUR_MS = 3_600_000;
const FIRST_RETRY_MS = 5_000;
const PAST_EVERY_RETRY_MS = 200_000;
const STEP_MS = 5_000;
const MOST_STEPS = 200;
const RETRY_ANSWER = { timeout: 10_000, interval: 10 };
const REFUSAL = Object.assign(new Error('The exchange refused this cancel'), { code: -4000 });
const UNKNOWN_ORDER = { code: -2011, message: 'Unknown order sent.' };
const LEFT_NOTICES = new Set(['stopLeftAfterClose', 'targetLeftAfterClose', 'oldStopNotCancelled', 'oldTargetNotCancelled']);

type TradeValues = typeof tradeExecutions.$inferInsert;
type ProtectionType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';

interface CloseRoute {
  heldBefore: number;
  endsAs: 'closed' | 'cancelled';
  answersTheOwner: boolean;
  entry?: () => Promise<Partial<TradeValues>>;
  prepare?: () => Promise<unknown>;
  close: (trade: TradeExecution) => Promise<unknown>;
}

const orderLeftNotices = (): string[] => notices.flatMap(({ translation }) => (translation && LEFT_NOTICES.has(translation.key) ? [translation.key] : []));

describe('the stop of a live futures trade that ended', () => {
  let wallet: Wallet;
  let caller: TestCaller;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await cleanupTables();
    fakeFuturesAccount.reset();
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
    notices.length = 0;
  });

  afterEach(() => {
    stream.shutdown();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const placeProtection = async (type: ProtectionType = 'STOP_MARKET', price = STOP_PRICE): Promise<string> => {
    const { algoId } = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type, quantity: String(QUANTITY), triggerPrice: String(price), reduceOnly: 'true',
    });
    return String(algoId);
  };

  const store = async (values: Partial<TradeValues> = {}): Promise<TradeExecution> => {
    const [trade] = await getTestDatabase().insert(tradeExecutions).values({
      id: generateEntityId(),
      userId: wallet.userId,
      walletId: wallet.id,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: String(fakeFuturesAccount.MARK_PRICE),
      quantity: String(QUANTITY),
      status: 'open',
      openedAt: new Date(Date.now() - ONE_HOUR_MS),
      marketType: 'FUTURES',
      leverage: 10,
      ...values,
    }).returning();
    return trade!;
  };

  const statusOf = async ({ id }: TradeExecution): Promise<TradeExecution['status'] | undefined> =>
    (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)))[0]?.status;

  const untilTheNoticesCount = async (count: number, trade: TradeExecution): Promise<void> => {
    for (let step = 0; step < MOST_STEPS && orderLeftNotices().length < count; step++) {
      await vi.advanceTimersByTimeAsync(STEP_MS);
      await statusOf(trade);
    }
  };

  const recordEntryOrder = async (orderId: string, type: string, price: number): Promise<string> => {
    await createTestOrder({
      userId: wallet.userId, walletId: wallet.id, orderId, symbol: SYMBOL, side: 'BUY', type, price: String(price), origQty: String(QUANTITY), executedQty: '0', status: 'NEW',
    });
    return orderId;
  };

  const conditionalEntry = async (): Promise<Partial<TradeValues>> => {
    const { algoId } = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', quantity: String(QUANTITY), triggerPrice: String(ENTRY_TRIGGER_PRICE), clientAlgoId: generateFuturesClientOrderId(),
    });
    return { status: 'pending', entryOrderType: 'STOP_MARKET', entryOrderId: await recordEntryOrder(String(algoId), 'STOP_MARKET', ENTRY_TRIGGER_PRICE), entryPrice: String(ENTRY_TRIGGER_PRICE) };
  };

  const restingEntryPlacedByHand = async (): Promise<Partial<TradeValues>> => {
    const { orderId } = await new fakeFuturesAccount.Client().submitNewOrder({
      symbol: SYMBOL, side: 'BUY', type: 'LIMIT', quantity: QUANTITY, price: HAND_PLACED_PRICE, newClientOrderId: HAND_PLACED,
    });
    return { status: 'pending', entryOrderType: 'LIMIT', entryOrderId: await recordEntryOrder(String(orderId), 'LIMIT', HAND_PLACED_PRICE), entryPrice: String(HAND_PLACED_PRICE) };
  };

  const ROUTES: Record<string, CloseRoute> = {
    'the close button': {
      heldBefore: QUANTITY,
      endsAs: 'closed',
      answersTheOwner: true,
      close: ({ id }) => caller.trading.closeTradeExecution({ id }),
    },
    'the close button on a position that is already gone': {
      heldBefore: QUANTITY,
      endsAs: 'closed',
      answersTheOwner: true,
      prepare: async () => fakeFuturesAccount.closeOnTheExchange(),
      close: ({ id }) => caller.trading.closeTradeExecution({ id }),
    },
    'position sync': {
      heldBefore: 0,
      endsAs: 'closed',
      answersTheOwner: false,
      close: () => new PositionSyncService().syncWallet(wallet),
    },
    'position sync when only another entry is still held': {
      heldBefore: OTHER_QUANTITY,
      endsAs: 'closed',
      answersTheOwner: false,
      prepare: () => store({ quantity: String(OTHER_QUANTITY), openedAt: new Date(Date.now() - ONE_HOUR_MS / 2) }),
      close: () => new PositionSyncService().syncWallet(wallet),
    },
    'the startup audit': {
      heldBefore: 0,
      endsAs: 'closed',
      answersTheOwner: false,
      close: () => runStartupAudit({ walletId: wallet.id, checks: ['positions'] }),
    },
    'an exit of the monitor': {
      heldBefore: QUANTITY,
      endsAs: 'closed',
      answersTheOwner: true,
      close: (trade) => positionMonitorService.executeExit(trade, TARGET_PRICE, 'TAKE_PROFIT'),
    },
    'the cancel of a resting add after another trade closed': {
      heldBefore: 0,
      endsAs: 'cancelled',
      answersTheOwner: false,
      entry: conditionalEntry,
      close: () => cancelPendingEntryOrders(
        { connections: new Map([[wallet.id, { apiClient: new USDMClient() }]]), getCachedWallet: async () => wallet }, wallet.id, SYMBOL, 'the-closed-trade',
      ),
    },
    'the cancel of a pending entry': {
      heldBefore: 0,
      endsAs: 'cancelled',
      answersTheOwner: true,
      entry: conditionalEntry,
      close: ({ id }) => caller.trading.closeTradeExecution({ id }),
    },
  };

  describe.each(Object.entries(ROUTES))('by %s', (_name, { heldBefore, endsAs, answersTheOwner, entry, prepare, close }) => {
    const openWithAStop = async (): Promise<{ trade: TradeExecution; stopId: string }> => {
      if (heldBefore > 0) fakeFuturesAccount.hold(heldBefore, fakeFuturesAccount.MARK_PRICE);
      const entryValues = await entry?.();
      const stopId = await placeProtection();
      const trade = await store({ stopLoss: String(STOP_PRICE), stopLossAlgoId: stopId, stopLossIsAlgo: true, ...entryValues });
      await prepare?.();
      return { trade, stopId };
    };

    it('is cancelled by the retry, with no notice, when the exchange refused the cancel at first', async () => {
      const { trade, stopId } = await openWithAStop();
      fakeFuturesAccount.refuseCancelOf(stopId, REFUSAL);

      await close(trade);
      expect(await statusOf(trade)).toBe(endsAs);
      expect(fakeFuturesAccount.workingAlgoIds()).toContain(stopId);
      fakeFuturesAccount.acceptCancels();
      await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS);

      await vi.waitFor(() => expect(fakeFuturesAccount.workingAlgoIds()).not.toContain(stopId), RETRY_ANSWER);
      await vi.advanceTimersByTimeAsync(PAST_EVERY_RETRY_MS);
      expect(orderLeftNotices()).toEqual([]);
    });

    it('is announced once, and once more after the last retry, when the exchange keeps refusing', async () => {
      const { trade, stopId } = await openWithAStop();
      fakeFuturesAccount.refuseCancelOf(stopId, REFUSAL);

      await close(trade);
      expect(await statusOf(trade)).toBe(endsAs);
      expect(orderLeftNotices()).toEqual([]);
      if (answersTheOwner) expect(fakeFuturesAccount.cancelRequestsFor(stopId)).toBe(1);

      await untilTheNoticesCount(2, trade);
      await vi.advanceTimersByTimeAsync(PAST_EVERY_RETRY_MS);
      expect(orderLeftNotices()).toEqual(['stopLeftAfterClose', 'oldStopNotCancelled']);
    });

    it('gives no notice when it is no longer on the exchange', async () => {
      const { trade, stopId } = await openWithAStop();
      await new fakeFuturesAccount.Client().cancelAlgoOrder({ algoId: Number(stopId) });

      await close(trade);
      await vi.advanceTimersByTimeAsync(PAST_EVERY_RETRY_MS);

      expect(await statusOf(trade)).toBe(endsAs);
      expect(orderLeftNotices()).toEqual([]);
    });

    it('stays when another entry holds it, and so does the target of that entry', async () => {
      const { trade, stopId } = await openWithAStop();
      const targetId = await placeProtection('TAKE_PROFIT_MARKET', TARGET_PRICE);
      await store({ ...(await restingEntryPlacedByHand()), stopLossAlgoId: stopId, takeProfitAlgoId: targetId });

      await close(trade);
      await vi.advanceTimersByTimeAsync(PAST_EVERY_RETRY_MS);

      expect(await statusOf(trade)).toBe(endsAs);
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([stopId, targetId]);
      expect(orderLeftNotices()).toEqual([]);
    });
  });

  it('is cancelled by the close button when two entries closed together share it', async () => {
    fakeFuturesAccount.hold(QUANTITY * 2, fakeFuturesAccount.MARK_PRICE);
    const stopId = await placeProtection();
    await store({ stopLossAlgoId: stopId });
    const { id } = await store({ stopLossAlgoId: stopId });

    await caller.trading.closeTradeExecution({ id });

    expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]);
  });

  it('stays when the pending entry filled and opened while its cancel was on the way', async () => {
    const { orderId } = await new fakeFuturesAccount.Client().submitNewOrder({
      symbol: SYMBOL, side: 'BUY', type: 'LIMIT', quantity: QUANTITY, price: STOP_PRICE, newClientOrderId: generateFuturesClientOrderId(),
    });
    const stopId = await placeProtection();
    const trade = await store({ status: 'pending', entryOrderType: 'LIMIT', entryOrderId: await recordEntryOrder(String(orderId), 'LIMIT', STOP_PRICE), stopLossAlgoId: stopId });
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder').mockImplementationOnce(async () => {
      fakeFuturesAccount.fillWithoutAReport(String(orderId), QUANTITY, STOP_PRICE);
      await getTestDatabase().update(tradeExecutions).set({ status: 'open' }).where(eq(tradeExecutions.id, trade.id));
      throw UNKNOWN_ORDER;
    });

    await caller.trading.closeTradeExecution({ id: trade.id });
    await vi.advanceTimersByTimeAsync(PAST_EVERY_RETRY_MS);

    expect(await statusOf(trade)).toBe('open');
    expect(fakeFuturesAccount.workingAlgoIds()).toContain(stopId);
    expect(orderLeftNotices()).toEqual([]);
  });

  it('of a paper trade is left to the simulator', async () => {
    const paper = await createTestWallet({ userId: wallet.userId, walletType: 'paper', marketType: 'FUTURES' });
    const trade = await store({ walletId: paper.id, stopLossAlgoId: '1' });

    await caller.trading.closeTradeExecution({ id: trade.id, exitPrice: String(TARGET_PRICE) });

    expect(await statusOf(trade)).toBe('closed');
    expect(fakeFuturesAccount.cancelRequestsFor('1')).toBe(0);
  });
});
