import type { MarketType } from '@marketmind/types';
import { WebsocketClient, getWsKeyForProductGroup } from 'binance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { priceCache as priceRows } from '../../db/schema';
import { BinancePriceStreamService } from '../../services/binance-price-stream';
import { logger } from '../../services/logger';
import { positionMonitorService } from '../../services/position-monitor';
import { getCurrentPrice as positionMonitorPrice } from '../../services/position-monitor/price-service';
import { priceCache as pricesInMemory } from '../../services/price-cache';
import { getCurrentPrice as trailingStopPrice } from '../../services/trailing-stop-price';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';

const REST_PRICE = vi.hoisted(() => ({ SPOT: 49_900, FUTURES: 50_050 }));

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceClientForPrices: () => ({
    get24hrChangeStatistics: () => Promise.resolve({ lastPrice: String(REST_PRICE.SPOT) }),
  }),
  createBinanceFuturesClientForPrices: () => ({
    get24hrChangeStatistics: () => Promise.resolve({ lastPrice: String(REST_PRICE.FUTURES) }),
  }),
}));

vi.mock('../../services/binance-futures-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-futures-data')>()),
  getBinanceFuturesDataService: () => ({
    getMarkPrice: (symbol: string) => Promise.resolve({ symbol, markPrice: REST_PRICE.FUTURES }),
  }),
}));

const restPriceOverFetch = (url: string): Promise<Response> => {
  if (url.includes('/fapi/v1/premiumIndex')) return Promise.resolve(Response.json({ markPrice: String(REST_PRICE.FUTURES) }));
  if (url.includes('/api/v3/ticker/price')) return Promise.resolve(Response.json({ price: String(REST_PRICE.SPOT) }));
  return Promise.reject(new Error(`No fake answer for ${url}`));
};

type SdkStreamMarket = Parameters<typeof getWsKeyForProductGroup>[0];

interface Tick {
  symbol: string;
  from: SdkStreamMarket;
  price: number;
}

interface ReceivesStreamFrames {
  onWsMessage(frame: { type: 'message'; data: string }, wsKey: string, socket: undefined): void;
}

interface ProcessesTicks {
  processPriceUpdate(update: unknown): Promise<void>;
}

const NOW = new Date('2026-06-01T12:00:00.000Z');
const STALE = new Date(0);
const TICK_PRICE = 50_000;
const SYMBOL = 'BTCUSDT';
const FUTURES_KEY = 'BTCUSDT_FUTURES';
const SPOT_KEY = 'BTCUSDT';
const THIRTEEN_CHARACTER_SYMBOL = 'SYNTHETICUSDT';
const TWENTY_CHARACTER_SYMBOL = 'SYNTHETICSYMBOLXUSDT';
const LONG_FUTURES_SYMBOLS = [THIRTEEN_CHARACTER_SYMBOL, TWENTY_CHARACTER_SYMBOL];

describe('price row per market', () => {
  const openStreams: BinancePriceStreamService[] = [];
  let subscribed: MockInstance<WebsocketClient['subscribeAggregateTrades']>;
  let rowWrites: MockInstance<typeof positionMonitorService.updatePrice>;
  let warn: MockInstance<typeof logger.warn>;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    pricesInMemory.clear();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    vi.stubGlobal('fetch', restPriceOverFetch);
    subscribed = vi.spyOn(WebsocketClient.prototype, 'subscribeAggregateTrades').mockResolvedValue(undefined);
    rowWrites = vi.spyOn(positionMonitorService, 'updatePrice');
    warn = vi.spyOn(logger, 'warn');
  });

  afterEach(() => {
    for (const stream of openStreams.splice(0)) stream.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const streamReceives = async (ticks: Tick[]): Promise<void> => {
    const stream = new BinancePriceStreamService();
    openStreams.push(stream);
    const reconciled = vi.spyOn(stream, 'reconcileSubscriptions');
    const processed = vi.spyOn(stream as unknown as ProcessesTicks, 'processPriceUpdate');
    stream.start();
    await reconciled.mock.results[0]?.value;

    for (const { symbol, from, price } of ticks) {
      stream.subscribeSymbol(symbol);
      const sdkClient = subscribed.mock.contexts.at(-1) as unknown as ReceivesStreamFrames;
      const trade = { e: 'aggTrade', E: NOW.getTime(), s: symbol, a: 1, p: String(price), q: '1', f: 1, l: 1, T: NOW.getTime(), m: false };
      sdkClient.onWsMessage(
        { type: 'message', data: JSON.stringify({ stream: `${symbol.toLowerCase()}@aggTrade`, data: trade }) },
        getWsKeyForProductGroup(from, 'aggTrade'),
        undefined,
      );
    }

    await Promise.all([...processed.mock.results, ...rowWrites.mock.results].map((call) => call.value));
  };

  const storedPrices = async (): Promise<Record<string, number>> => {
    const rows = await getTestDatabase().select().from(priceRows);
    return Object.fromEntries(rows.map((row) => [row.symbol, Number(row.price)]));
  };

  describe('a tick from the price stream', () => {
    it('stores a futures tick under the futures key only', async () => {
      await streamReceives([{ symbol: SYMBOL, from: 'usdm', price: TICK_PRICE }]);

      expect(await storedPrices()).toEqual({ [FUTURES_KEY]: TICK_PRICE });
    });

    it('stores a spot tick under the spot key only', async () => {
      await streamReceives([{ symbol: SYMBOL, from: 'spot', price: TICK_PRICE }]);

      expect(await storedPrices()).toEqual({ [SPOT_KEY]: TICK_PRICE });
    });

    it.each(LONG_FUTURES_SYMBOLS)('stores a futures tick of %s', async (symbol) => {
      await streamReceives([{ symbol, from: 'usdm', price: TICK_PRICE }]);

      expect(await storedPrices()).toEqual({ [`${symbol}_FUTURES`]: TICK_PRICE });
    });

    it('stores nothing for ticks from a market the app does not trade and says so once', async () => {
      await streamReceives([
        { symbol: 'BTCUSD_PERP', from: 'coinm', price: TICK_PRICE },
        { symbol: 'ETHUSD_PERP', from: 'coinm', price: TICK_PRICE },
      ]);

      expect(await storedPrices()).toEqual({});
      const reasonsLogged = warn.mock.calls.filter(([details]) => (details as { wsMarket?: string }).wsMarket === 'coinm');
      expect(reasonsLogged).toHaveLength(1);
    });
  });

  describe.each([
    ['position monitor', positionMonitorPrice],
    ['trailing stop', trailingStopPrice],
  ] as const)('the %s price lookup', (_reader, currentPrice) => {
    it.each([
      { title: 'takes the latest futures tick as the futures price', from: 'usdm', lookup: 'FUTURES', expected: TICK_PRICE },
      { title: 'takes the latest spot tick as the spot price', from: 'spot', lookup: 'SPOT', expected: TICK_PRICE },
      { title: 'does not take a futures tick as the spot price', from: 'usdm', lookup: 'SPOT', expected: REST_PRICE.SPOT },
      { title: 'does not take a spot tick as the futures price', from: 'spot', lookup: 'FUTURES', expected: REST_PRICE.FUTURES },
    ] as const)('$title', async ({ from, lookup, expected }) => {
      await streamReceives([{ symbol: SYMBOL, from, price: TICK_PRICE }]);

      expect(await currentPrice(SYMBOL, lookup)).toBe(expected);
    });

    it.each(LONG_FUTURES_SYMBOLS)('returns the futures price of %s and stores it', async (symbol) => {
      expect(await currentPrice(symbol, 'FUTURES')).toBe(REST_PRICE.FUTURES);
      expect(await storedPrices()).toEqual({ [`${symbol}_FUTURES`]: REST_PRICE.FUTURES });
    });
  });

  describe('invalidating a price', () => {
    const freshKeys = async (): Promise<string[]> => {
      const rows = await getTestDatabase().select().from(priceRows);
      return rows.filter((row) => row.timestamp.getTime() !== STALE.getTime()).map((row) => row.symbol);
    };

    it.each([
      { marketType: 'FUTURES', stillFresh: SPOT_KEY },
      { marketType: 'SPOT', stillFresh: FUTURES_KEY },
    ] as const)('marks only the $marketType price of the symbol stale', async ({ marketType, stillFresh }) => {
      await getTestDatabase().insert(priceRows).values([
        { symbol: SPOT_KEY, price: String(REST_PRICE.SPOT), timestamp: NOW },
        { symbol: FUTURES_KEY, price: String(REST_PRICE.FUTURES), timestamp: NOW },
      ]);

      await positionMonitorService.invalidatePriceCache({ symbol: SYMBOL, marketType: marketType satisfies MarketType });

      expect(await freshKeys()).toEqual([stillFresh]);
    });
  });
});
