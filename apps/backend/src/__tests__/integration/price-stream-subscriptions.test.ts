import type { MarketType } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { customSymbolComponents, customSymbols, tradeExecutions } from '../../db/schema';
import { binancePriceStreamService } from '../../services/binance/binance-price-stream';
import { CustomSymbolService } from '../../services/custom-symbols/custom-symbol-service';
import { positionMonitorService } from '../../services/position-monitor';
import { priceCache } from '../../services/market-data/price-cache';
import { connectionOf, createPriceStreamHarness } from '../helpers/price-stream-harness';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const FUTURES_PRICE = 50_050;
const SPOT_PRICE = 49_900;
const NEXT_SPOT_PRICE = 49_950;
const NEXT_FUTURES_PRICE = 50_100;
const BASKET = 'BASKET1';
const BASKET_BASE_VALUE = 100;
const RECONCILE_INTERVAL_MS = 15_000;
const SPOT_MESSAGES_PER_SECOND_LIMIT = 5;
const SYMBOLS_OPENED_AT_ONCE = ['ADAUSDT', 'BNBUSDT', 'DOTUSDT', 'ETHUSDT', 'LTCUSDT', 'SOLUSDT', 'XRPUSDT'];

const SPOT_STREAM = `${connectionOf('spot')} btcusdt@aggTrade`;
const FUTURES_STREAM = `${connectionOf('usdm')} btcusdt@aggTrade`;

const renderer = vi.hoisted(() => ({
  watchedSymbols: [] as string[],
  prices: [] as Array<[symbol: string, price: number]>,
}));

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({
    getActiveRooms: () => renderer.watchedSymbols,
    emitPriceUpdate: (symbol: string, price: number) => { renderer.prices.push([symbol, price]); },
    emitKlineUpdate: () => undefined,
  }),
}));

describe('price stream subscriptions', () => {
  const priceStream = createPriceStreamHarness();

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    priceCache.clear();
    renderer.watchedSymbols = [];
    renderer.prices.length = 0;
  });

  afterEach(() => {
    priceStream.stopAll();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const openPosition = async (marketType: MarketType, symbol = SYMBOL) => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType });
    return createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol, marketType });
  };

  const closePosition = async ({ id }: { id: string }): Promise<void> => {
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, id));
  };

  describe('of a symbol needed on two markets', () => {
    it('are open on both for a spot and a futures position', async () => {
      await openPosition('SPOT');
      await openPosition('FUTURES');

      await priceStream.start();

      expect(priceStream.openStreams()).toEqual([SPOT_STREAM, FUTURES_STREAM].sort());
    });

    it('are open on both for a spot position whose chart is open', async () => {
      await openPosition('SPOT');
      renderer.watchedSymbols = [SYMBOL];

      await priceStream.start();

      expect(priceStream.openStreams()).toEqual([SPOT_STREAM, FUTURES_STREAM].sort());
    });

    it('are both open again after both connections are lost', async () => {
      await openPosition('SPOT');
      renderer.watchedSymbols = [SYMBOL];
      const stream = await priceStream.start();

      priceStream.loseConnection(stream, 'spot');
      priceStream.loseConnection(stream, 'usdm');
      await priceStream.reconnect(stream, 'spot');
      await priceStream.reconnect(stream, 'usdm');
      await stream.reconcileSubscriptions();

      expect(priceStream.openStreams()).toEqual([SPOT_STREAM, FUTURES_STREAM].sort());
    });

    it.each([
      { released: 'SPOT', kept: FUTURES_STREAM },
      { released: 'FUTURES', kept: SPOT_STREAM },
    ] as const)('close on $released alone when only that need ends', async ({ released, kept }) => {
      const positions = { SPOT: await openPosition('SPOT'), FUTURES: await openPosition('FUTURES') };
      const stream = await priceStream.start();

      await closePosition(positions[released]);
      await stream.reconcileSubscriptions();

      expect(priceStream.openStreams()).toEqual([kept]);
    });
  });

  it('gives a spot position its spot tick while its chart streams futures', async () => {
    await openPosition('SPOT');
    renderer.watchedSymbols = [SYMBOL];
    const stream = await priceStream.start();
    vi.stubGlobal('fetch', () => Promise.reject(new Error('The price must come from the stream')));
    const spotIsStreaming = priceStream.openStreams().includes(SPOT_STREAM);

    await priceStream.deliver(stream, [
      { symbol: SYMBOL, from: 'usdm', price: FUTURES_PRICE },
      ...(spotIsStreaming ? [{ symbol: SYMBOL, from: 'spot', price: SPOT_PRICE } as const] : []),
    ]);

    expect(spotIsStreaming).toBe(true);
    expect(await positionMonitorService.getCurrentPrice(SYMBOL, 'SPOT')).toBe(SPOT_PRICE);
    expect(await positionMonitorService.getCurrentPrice(SYMBOL, 'FUTURES')).toBe(FUTURES_PRICE);
  });

  describe('decide which price the renderer gets', () => {
    const spotTick = { symbol: SYMBOL, from: 'spot', price: SPOT_PRICE } as const;
    const nextSpotTick = { symbol: SYMBOL, from: 'spot', price: NEXT_SPOT_PRICE } as const;
    const futuresTick = { symbol: SYMBOL, from: 'usdm', price: FUTURES_PRICE } as const;
    const nextFuturesTick = { symbol: SYMBOL, from: 'usdm', price: NEXT_FUTURES_PRICE } as const;

    it('futures only, while the symbol streams on both', async () => {
      await openPosition('SPOT');
      renderer.watchedSymbols = [SYMBOL];
      const stream = await priceStream.start();

      await priceStream.deliver(stream, [futuresTick, spotTick, nextFuturesTick, nextSpotTick]);

      expect(renderer.prices).toEqual([[SYMBOL, FUTURES_PRICE], [SYMBOL, NEXT_FUTURES_PRICE]]);
    });

    it('spot again, once futures is released', async () => {
      await openPosition('SPOT');
      const futuresPosition = await openPosition('FUTURES');
      const stream = await priceStream.start();
      await priceStream.deliver(stream, [futuresTick, spotTick]);

      await closePosition(futuresPosition);
      await stream.reconcileSubscriptions();
      await priceStream.deliver(stream, [nextSpotTick]);

      expect(renderer.prices).toEqual([[SYMBOL, FUTURES_PRICE], [SYMBOL, NEXT_SPOT_PRICE]]);
    });

    it('spot, while the symbol streams on spot only', async () => {
      await openPosition('SPOT');
      const stream = await priceStream.start();

      await priceStream.deliver(stream, [spotTick]);

      expect(renderer.prices).toEqual([[SYMBOL, SPOT_PRICE]]);
    });

    it('spot, while the futures stream has sent no tick', async () => {
      await openPosition('SPOT');
      renderer.watchedSymbols = [SYMBOL];
      const stream = await priceStream.start();

      await priceStream.deliver(stream, [spotTick, nextSpotTick]);

      expect(renderer.prices).toEqual([[SYMBOL, SPOT_PRICE], [SYMBOL, NEXT_SPOT_PRICE]]);
    });

    it('spot, after the futures connection is lost and comes back silent', async () => {
      await openPosition('SPOT');
      renderer.watchedSymbols = [SYMBOL];
      const stream = await priceStream.start();
      await priceStream.deliver(stream, [futuresTick, spotTick]);

      priceStream.loseConnection(stream, 'usdm');
      await priceStream.reconnect(stream, 'usdm');
      await priceStream.deliver(stream, [nextSpotTick]);

      expect(renderer.prices).toEqual([[SYMBOL, FUTURES_PRICE], [SYMBOL, NEXT_SPOT_PRICE]]);
    });

    it('still futures, after only the spot connection is lost', async () => {
      await openPosition('SPOT');
      renderer.watchedSymbols = [SYMBOL];
      const stream = await priceStream.start();
      await priceStream.deliver(stream, [futuresTick]);

      priceStream.loseConnection(stream, 'spot');
      await priceStream.reconnect(stream, 'spot');
      await priceStream.deliver(stream, [spotTick]);

      expect(renderer.prices).toEqual([[SYMBOL, FUTURES_PRICE]]);
    });
  });

  it('move a basket only with ticks from the market of its component', async () => {
    const [basket] = await getTestDatabase().insert(customSymbols).values({
      symbol: BASKET,
      name: BASKET,
      category: 'other',
      baseValue: String(BASKET_BASE_VALUE),
      weightingMethod: 'EQUAL',
      lastRebalancedAt: new Date(),
    }).returning();
    await getTestDatabase().insert(customSymbolComponents).values({
      customSymbolId: basket!.id,
      symbol: SYMBOL,
      marketType: 'SPOT',
      weight: '1',
      basePrice: String(SPOT_PRICE),
    });
    vi.stubGlobal('fetch', () => Promise.reject(new Error('No network in this test')));
    const baskets = new CustomSymbolService();
    vi.spyOn(baskets as unknown as { backfillAllActiveSymbols: () => Promise<void> }, 'backfillAllActiveSymbols').mockResolvedValue(undefined);
    const stream = await priceStream.start(binancePriceStreamService);
    await baskets.start();
    await vi.waitFor(() => expect(priceStream.openStreams()).toEqual([SPOT_STREAM]));

    await priceStream.deliver(stream, [
      { symbol: SYMBOL, from: 'usdm', price: FUTURES_PRICE },
      { symbol: SYMBOL, from: 'spot', price: SPOT_PRICE },
    ]);

    expect(renderer.prices.filter(([symbol]) => symbol === BASKET)).toEqual([[BASKET, BASKET_BASE_VALUE]]);
  });

  describe('are reconciled', () => {
    it('for a position opened while the stream runs, by the next check', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const stream = await priceStream.start();
      await openPosition('SPOT');
      const reconciles = vi.spyOn(stream, 'reconcileSubscriptions');
      reconciles.mockClear();

      vi.advanceTimersByTime(RECONCILE_INTERVAL_MS);
      await reconciles.mock.results[0]?.value;

      expect(priceStream.openStreams()).toEqual([SPOT_STREAM]);
    });

    it('without a message to the exchange when nothing changed', async () => {
      await openPosition('SPOT');
      renderer.watchedSymbols = [SYMBOL];
      const stream = await priceStream.start();
      const requestsAtStart = [...priceStream.requests];

      await stream.reconcileSubscriptions();
      await stream.reconcileSubscriptions();

      expect(requestsAtStart).toHaveLength(2);
      expect(priceStream.requests).toEqual(requestsAtStart);
    });

    it('with one message per connection however many symbols changed', async () => {
      await openPosition('SPOT');
      const stream = await priceStream.start();
      const requestsAtStart = priceStream.requests.length;
      const positions = [];
      for (const symbol of SYMBOLS_OPENED_AT_ONCE) positions.push(await openPosition('SPOT', symbol));

      await stream.reconcileSubscriptions();
      const opening = priceStream.requests.slice(requestsAtStart);
      for (const position of positions) await closePosition(position);
      await stream.reconcileSubscriptions();
      const closing = priceStream.requests.slice(requestsAtStart + opening.length);

      const streams = SYMBOLS_OPENED_AT_ONCE.map((symbol) => `${symbol.toLowerCase()}@aggTrade`);
      expect(streams.length).toBeGreaterThan(SPOT_MESSAGES_PER_SECOND_LIMIT);
      expect(opening).toEqual([{ connection: connectionOf('spot'), method: 'SUBSCRIBE', params: expect.arrayContaining(streams) }]);
      expect(closing).toEqual([{ connection: connectionOf('spot'), method: 'UNSUBSCRIBE', params: expect.arrayContaining(streams) }]);
    });

    it('one at a time, and once more for a change that arrives meanwhile', async () => {
      const stream = await priceStream.start();
      let running = 0;
      let mostRunning = 0;
      const reader = stream as unknown as { neededSubscriptions: () => Promise<Map<string, unknown>> };
      const readNeeds = reader.neededSubscriptions.bind(stream);
      const reads = vi.spyOn(reader, 'neededSubscriptions').mockImplementation(async () => {
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        const needs = await readNeeds();
        running -= 1;
        return needs;
      });

      await Promise.all([stream.reconcileSubscriptions(), stream.reconcileSubscriptions(), stream.reconcileSubscriptions()]);

      expect(mostRunning).toBe(1);
      expect(reads).toHaveBeenCalledTimes(2);
    });
  });
});
