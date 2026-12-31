import type { AppNotificationPayload, RiskAlertPayload } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import type { Wallet } from '../../db/schema';
import { logger } from '../../logging/logger';
import { OpportunityCostManagerService } from '../../services/auto-trading/opportunity-cost-manager';
import { priceCache } from '../../services/market-data/price-cache';
import { generateEntityId } from '../../utils/id';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = 100;
const TICK_SIZE = 0.01;
const BARS_IN_TRADE = 25;
const EXCHANGE_UNREACHABLE = 'Network timeout';
const EXCHANGE_REFUSAL = 'Order would immediately trigger.';

const LONG = {
  side: 'LONG',
  closeSide: 'SELL',
  stop: 95,
  marketPrice: 100.437,
  unroundedTightenedStop: 100.32775,
  tightenedStop: 100.33,
  highestPrice: 100.45,
  lowestPrice: 99.9,
} as const;

const SHORT = {
  side: 'SHORT',
  closeSide: 'BUY',
  stop: 105,
  marketPrice: 99.563,
  unroundedTightenedStop: 99.67225,
  tightenedStop: 99.67,
  highestPrice: 100.1,
  lowestPrice: 99.55,
} as const;

const HIGHER_MARKET_PRICE = 100.837;
const STOP_TIGHTENED_AT_THE_HIGHER_PRICE = 100.63;
const STOP_ALREADY_TIGHTER = 100.4;
const STOP_MOVED_BY_HAND = 97;
const HIGHEST_PRICE_OF_A_TRADE_THAT_MOVED = 101;

const TIGHTENING_BY_TRIGGER = {
  'a stale trade set to Tighten Stop': { staleTradeAction: 'TIGHTEN_STOP', timeBasedStopTighteningEnabled: false, tradeMoved: false },
  'time-based tightening': { staleTradeAction: 'ALERT_ONLY', timeBasedStopTighteningEnabled: true, tradeMoved: true },
} as const;

type Trigger = keyof typeof TIGHTENING_BY_TRIGGER;

const WALLET_OPTIONS_BY_KIND = {
  live: { walletType: 'live', apiKey: 'live-key', apiSecret: 'live-secret' },
  testnet: { walletType: 'testnet', apiKey: 'testnet-key', apiSecret: 'testnet-secret' },
  paper: { walletType: 'paper' },
} as const;

type WalletKind = keyof typeof WALLET_OPTIONS_BY_KIND;

const exchange = createFakeFuturesExchange();
const riskAlerts = vi.hoisted(() => [] as Array<{ walletId: string; alert: RiskAlertPayload }>);
const notifications = vi.hoisted(() => [] as Array<{ walletId: string; notification: AppNotificationPayload }>);
const market = vi.hoisted(() => ({ price: 0 }));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Pick<Wallet, 'walletType'>) => exchange.clientFor(wallet),
  getSpotClient: () => {
    throw new Error('No spot order is expected from stop tightening');
  },
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: () => Promise.resolve(new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: TICK_SIZE }]])),
  }),
}));

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({
    emitRiskAlert: (walletId: string, alert: RiskAlertPayload) => {
      riskAlerts.push({ walletId, alert });
    },
    emitNotification: (walletId: string, notification: AppNotificationPayload) => {
      notifications.push({ walletId, notification });
    },
    emitPositionUpdate: () => undefined,
  }),
}));

interface PositionOptions {
  walletKind: WalletKind;
  marketType?: 'FUTURES' | 'SPOT';
  direction?: typeof LONG | typeof SHORT;
  trigger?: Trigger;
  storedStop?: number | null;
  stopOrder?: 'algo order on the exchange' | 'regular order id' | 'none';
}

const openPosition = async ({
  walletKind,
  marketType = 'FUTURES',
  direction = LONG,
  trigger = 'a stale trade set to Tighten Stop',
  storedStop = direction.stop,
  stopOrder = 'algo order on the exchange',
}: PositionOptions) => {
  const { user } = await createAuthenticatedUser();
  const db = getTestDatabase();
  const wallet = await createTestWallet({ userId: user.id, marketType, ...WALLET_OPTIONS_BY_KIND[walletKind] });
  const tightening = TIGHTENING_BY_TRIGGER[trigger];

  await db.insert(autoTradingConfig).values({
    id: generateEntityId(),
    userId: user.id,
    walletId: wallet.id,
    isEnabled: true,
    opportunityCostEnabled: true,
    maxHoldingPeriodBars: 20,
    stalePriceThresholdPercent: '0.5',
    staleTradeAction: tightening.staleTradeAction,
    timeBasedStopTighteningEnabled: tightening.timeBasedStopTighteningEnabled,
    timeTightenAfterBars: 10,
    timeTightenPercentPerBar: '5',
    enabledSetupTypes: JSON.stringify(['larry-williams-9-1']),
  });

  const stopOnExchange = stopOrder === 'algo order on the exchange'
    ? exchange.placeAlgoOrder({
      symbol: SYMBOL,
      side: direction.closeSide,
      type: 'STOP_MARKET',
      triggerPrice: String(storedStop ?? direction.stop),
      quantity: QUANTITY,
      reduceOnly: true,
    })
    : null;

  const executionId = generateEntityId();
  await db.insert(tradeExecutions).values({
    id: executionId,
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: direction.side,
    entryPrice: String(ENTRY_PRICE),
    quantity: QUANTITY,
    status: 'open',
    marketType,
    barsInTrade: BARS_IN_TRADE,
    highestPriceSinceEntry: String(tightening.tradeMoved ? HIGHEST_PRICE_OF_A_TRADE_THAT_MOVED : direction.highestPrice),
    lowestPriceSinceEntry: String(direction.lowestPrice),
    stopLoss: storedStop === null ? null : String(storedStop),
    stopLossAlgoId: stopOnExchange?.algoId ?? null,
    stopLossOrderId: stopOrder === 'regular order id' ? exchange.placeRegularOrder() : null,
    stopLossIsAlgo: stopOnExchange !== null,
    openedAt: new Date(),
  });

  market.price = direction.marketPrice;
  return { executionId, walletId: wallet.id, stopOnExchange };
};

const readExecution = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!row) throw new Error(`Execution ${executionId} not found`);
  return row;
};

const stopsOnExchange = () =>
  exchange.openAlgoOrders('STOP_MARKET').map((order) => ({ algoId: order.algoId, side: order.side, triggerPrice: Number(order.triggerPrice) }));

const stopOrderCountAfterEachRequest = () => exchange.openCountAfterEachRequest('STOP_MARKET');

describe('stop tightening against the stop that lives on the exchange', () => {
  let warn: MockInstance<typeof logger.warn>;
  let tightening: OpportunityCostManagerService;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    riskAlerts.length = 0;
    notifications.length = 0;
    vi.spyOn(priceCache, 'fetchPrice').mockImplementation(() => Promise.resolve(market.price));
    warn = vi.spyOn(logger, 'warn');
    tightening = new OpportunityCostManagerService();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const reasonsLoggedFor = (executionId: string) =>
    warn.mock.calls.filter(([details]) => (details as { executionId?: string }).executionId === executionId);

  describe('a futures position with its stop order on the exchange', () => {
    it.each(['live', 'testnet'] as const)('moves the exchange stop of a %s wallet and stores the price it sent', async (walletKind) => {
      const { executionId, stopOnExchange } = await openPosition({ walletKind });

      await tightening.checkAllPositions();

      const [movedStop, ...otherStops] = stopsOnExchange();
      expect(otherStops).toEqual([]);
      expect(movedStop).toMatchObject({ side: LONG.closeSide, triggerPrice: LONG.tightenedStop });
      expect(movedStop?.algoId).not.toBe(stopOnExchange?.algoId);
      const row = await readExecution(executionId);
      expect(Number(row.stopLoss)).toBe(LONG.tightenedStop);
      expect(Number(row.originalStopLoss)).toBe(LONG.stop);
      expect(row).toMatchObject({ stopLossAlgoId: movedStop?.algoId, stopLossOrderId: null, stopLossIsAlgo: true });
    });

    it('leaves no stop when the trade closes while the tightened one is placed', async () => {
      const { executionId } = await openPosition({ walletKind: 'live' });
      const submit = exchange.client.submitAlgoOrder;
      vi.spyOn(exchange.client, 'submitAlgoOrder').mockImplementationOnce(async (params) => {
        await getTestDatabase().update(tradeExecutions).set({ status: 'closed', stopLossAlgoId: null }).where(eq(tradeExecutions.id, executionId));
        return submit(params);
      });

      await tightening.checkAllPositions();

      expect(exchange.acceptedSubmissions('STOP_MARKET')).toHaveLength(1);
      expect(stopsOnExchange()).toEqual([]);
      expect((await readExecution(executionId)).stopLossAlgoId).toBeNull();
    });

    it('leaves a stop moved by hand after the check alone', async () => {
      const { executionId, stopOnExchange } = await openPosition({ walletKind: 'live' });
      vi.spyOn(priceCache, 'fetchPrice').mockImplementation(async () => {
        await getTestDatabase().update(tradeExecutions).set({ stopLoss: String(STOP_MOVED_BY_HAND) }).where(eq(tradeExecutions.id, executionId));
        return market.price;
      });

      await tightening.checkAllPositions();

      expect(stopsOnExchange().map(({ algoId }) => algoId)).toEqual([stopOnExchange?.algoId]);
      expect(Number((await readExecution(executionId)).stopLoss)).toBe(STOP_MOVED_BY_HAND);
    });

    it('moves the exchange stop on time-based tightening too', async () => {
      const { executionId } = await openPosition({ walletKind: 'live', trigger: 'time-based tightening' });

      await tightening.checkAllPositions();

      expect(stopsOnExchange().map((stop) => stop.triggerPrice)).toEqual([LONG.tightenedStop]);
      expect(Number((await readExecution(executionId)).stopLoss)).toBe(LONG.tightenedStop);
    });

    it('moves the stop of a short down, towards the price', async () => {
      const { executionId } = await openPosition({ walletKind: 'live', direction: SHORT });

      await tightening.checkAllPositions();

      expect(stopsOnExchange()).toMatchObject([{ side: SHORT.closeSide, triggerPrice: SHORT.tightenedStop }]);
      expect(Number((await readExecution(executionId)).stopLoss)).toBe(SHORT.tightenedStop);
    });

    it('never leaves the position without a stop while it moves it', async () => {
      await openPosition({ walletKind: 'live' });

      await tightening.checkAllPositions();

      expect(stopOrderCountAfterEachRequest()).toEqual([2, 1]);
    });

    it('sends one order, not two, when two passes see the same price', async () => {
      await openPosition({ walletKind: 'live' });

      await tightening.checkAllPositions();
      const stopsAfterTheFirstPass = stopsOnExchange();
      await tightening.checkAllPositions();

      expect(stopOrderCountAfterEachRequest()).toHaveLength(2);
      expect(stopsOnExchange()).toEqual(stopsAfterTheFirstPass);
    });

    it('leaves a stop that is already tighter where it is', async () => {
      const { executionId, stopOnExchange } = await openPosition({ walletKind: 'live', storedStop: STOP_ALREADY_TIGHTER });
      const before = await readExecution(executionId);

      await tightening.checkAllPositions();

      expect(stopOrderCountAfterEachRequest()).toEqual([]);
      expect(stopsOnExchange()).toMatchObject([{ algoId: stopOnExchange?.algoId, triggerPrice: STOP_ALREADY_TIGHTER }]);
      expect(await readExecution(executionId)).toEqual(before);
    });
  });

  describe('when the old stop cannot be cancelled', () => {
    it('stores the tightened stop and announces the old order with its price', async () => {
      const { executionId, walletId, stopOnExchange } = await openPosition({ walletKind: 'live' });
      exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));

      await tightening.checkAllPositions();

      expect(stopsOnExchange().map((stop) => stop.triggerPrice)).toEqual([LONG.stop, LONG.tightenedStop]);
      expect(Number((await readExecution(executionId)).stopLoss)).toBe(LONG.tightenedStop);
      expect(notifications.map(({ walletId: receiver, notification }) => [receiver, notification.translation])).toEqual([
        [walletId, { key: 'oldStopStillOpen', params: { symbol: SYMBOL, orderId: stopOnExchange?.algoId, price: String(LONG.stop) } }],
      ]);
    });
  });

  describe('when the exchange refuses the new stop', () => {
    it('keeps the stop on the exchange and the row as they were', async () => {
      const { executionId, stopOnExchange } = await openPosition({ walletKind: 'live' });
      const before = await readExecution(executionId);
      exchange.rejectNewOrders(new Error(EXCHANGE_REFUSAL));

      await tightening.checkAllPositions();

      expect(stopsOnExchange()).toEqual([{ algoId: stopOnExchange?.algoId, side: LONG.closeSide, triggerPrice: LONG.stop }]);
      expect(await readExecution(executionId)).toEqual(before);
    });

    it('raises the protection alert once while the refusal lasts', async () => {
      const { executionId, walletId } = await openPosition({ walletKind: 'live' });
      exchange.rejectNewOrders(new Error(EXCHANGE_REFUSAL));

      await tightening.checkAllPositions();
      await tightening.checkAllPositions();

      expect(riskAlerts).toHaveLength(1);
      expect(riskAlerts[0]).toMatchObject({
        walletId,
        alert: { type: 'ENTRY_PROTECTION_FAILED', positionId: executionId, symbol: SYMBOL },
      });
      expect(riskAlerts[0]?.alert.message).toContain(EXCHANGE_REFUSAL);
      expect(riskAlerts[0]?.alert.translation).toEqual({
        key: 'stopNotMoved',
        params: {
          symbol: SYMBOL,
          from: String(LONG.stop),
          to: String(LONG.tightenedStop),
          reason: expect.stringContaining(EXCHANGE_REFUSAL),
        },
      });
    });

    it('raises the protection alert again for a refusal that follows a successful move', async () => {
      const { executionId } = await openPosition({ walletKind: 'live' });
      exchange.rejectNewOrders(new Error(EXCHANGE_REFUSAL));
      await tightening.checkAllPositions();
      exchange.acceptNewOrders();
      await tightening.checkAllPositions();
      market.price = HIGHER_MARKET_PRICE;
      exchange.rejectNewOrders(new Error(EXCHANGE_REFUSAL));

      await tightening.checkAllPositions();

      expect(riskAlerts).toHaveLength(2);
      expect(stopsOnExchange().map((stop) => stop.triggerPrice)).toEqual([LONG.tightenedStop]);
      expect(Number((await readExecution(executionId)).stopLoss)).toBe(LONG.tightenedStop);
    });

    it('moves the stop on the pass after the exchange accepts again', async () => {
      const { executionId } = await openPosition({ walletKind: 'live' });
      exchange.rejectNewOrders(new Error(EXCHANGE_REFUSAL));
      await tightening.checkAllPositions();
      exchange.acceptNewOrders();
      market.price = HIGHER_MARKET_PRICE;

      await tightening.checkAllPositions();

      expect(stopsOnExchange().map((stop) => stop.triggerPrice)).toEqual([STOP_TIGHTENED_AT_THE_HIGHER_PRICE]);
      expect(Number((await readExecution(executionId)).stopLoss)).toBe(STOP_TIGHTENED_AT_THE_HIGHER_PRICE);
    });
  });

  describe('a position of an exchange wallet with no futures stop order to move', () => {
    it.each([
      ['a futures position with a stored stop and no stop order', { stopOrder: 'none' }],
      ['a futures position with a stop order and no stored stop', { storedStop: null }],
      ['a long futures position with no stop at all', { storedStop: null, stopOrder: 'none' }],
      ['a short futures position with no stop at all', { direction: SHORT, storedStop: null, stopOrder: 'none' }],
      ['a spot position', { marketType: 'SPOT', stopOrder: 'regular order id' }],
    ] as const)('%s: sends nothing, keeps the row and says why once', async (_position, options) => {
      const { executionId } = await openPosition({ walletKind: 'live', ...options });
      const before = await readExecution(executionId);

      await tightening.checkAllPositions();
      await tightening.checkAllPositions();

      expect(stopOrderCountAfterEachRequest()).toEqual([]);
      expect(await readExecution(executionId)).toEqual(before);
      expect(reasonsLoggedFor(executionId)).toHaveLength(1);
      expect(riskAlerts).toEqual([]);
    });
  });

  describe('a paper wallet', () => {
    it('gets the tightened stop on its row and sends nothing to an exchange', async () => {
      const { executionId } = await openPosition({ walletKind: 'paper', stopOrder: 'none' });

      await tightening.checkAllPositions();

      expect(Number((await readExecution(executionId)).stopLoss)).toBeCloseTo(LONG.unroundedTightenedStop, 6);
      expect(stopOrderCountAfterEachRequest()).toEqual([]);
      expect(riskAlerts).toEqual([]);
    });
  });
});
