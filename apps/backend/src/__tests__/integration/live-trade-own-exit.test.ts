import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const { exchange, submitOrder } = vi.hoisted(() => ({
  exchange: {
    getOpenAlgoOrders: vi.fn(),
    getAllOpenOrders: vi.fn(),
    getPositionsV3: vi.fn(),
    getFuturesSymbolConfig: vi.fn(),
    getAccountInformationV3: vi.fn(),
    getAccountTrades: vi.fn(),
    getAlgoOrder: vi.fn(),
    getOrder: vi.fn(),
    cancelAlgoOrder: vi.fn(),
  },
  submitOrder: vi.fn(),
}));

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => exchange,
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => ({ submitOrder, cancelAlgoOrder: exchange.cancelAlgoOrder }),
}));

vi.mock('../../services/binance/binance-time-sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-time-sync')>()),
  getBinanceTimeOffset: () => 0,
}));

vi.mock('../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: () => ({ getSymbolFilters: async () => new Map([['BTCUSDT', { stepSize: 0.001, tickSize: 0.1 }]]) }),
}));

vi.mock('../../services/websocket', () => ({ getWebSocketService: () => null }));

import { binancePriceStreamService, type PriceUpdate } from '../../services/binance/binance-price-stream';
import { OrderSyncService } from '../../services/order-sync/order-sync';
import { positionMonitorService } from '../../services/position-monitor';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '50000';
const FIRST_QUANTITY = '0.003';
const SECOND_QUANTITY = '0.005';
const BOTH_QUANTITIES = '0.008';
const EXCHANGE_ORDER_ID = '700001';
const ONE_DAY_MS = 86_400_000;

type Side = 'LONG' | 'SHORT';
type Field = 'stopLoss' | 'takeProfit';
type TradeValues = Partial<Parameters<typeof createTestTradeExecution>[0]>;

const EXIT_REASON = { stopLoss: 'STOP_LOSS', takeProfit: 'TAKE_PROFIT' } as const;
const ALGO_COLUMN = { stopLoss: 'stopLossAlgoId', takeProfit: 'takeProfitAlgoId' } as const;
const REGULAR_COLUMN = { stopLoss: 'stopLossOrderId', takeProfit: 'takeProfitOrderId' } as const;
const LOWER_LEG = { price: '49000', crossedPrice: 48_000 };
const UPPER_LEG = { price: '52000', crossedPrice: 53_000 };

const legOf = (side: Side, field: Field) => ((side === 'LONG') === (field === 'stopLoss') ? LOWER_LEG : UPPER_LEG);

const priceStream = binancePriceStreamService as unknown as {
  lastPositionCheck: Map<string, number>;
  processPriceUpdate: (update: PriceUpdate) => Promise<void>;
};

const tick = async (price: number): Promise<void> => {
  priceStream.lastPositionCheck.clear();
  await priceStream.processPriceUpdate({ symbol: SYMBOL, price, timestamp: Date.now(), marketType: 'FUTURES' });
};

const openTrades = (): Promise<TradeExecution[]> =>
  getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.status, 'open'));

const poll = async (price: number): Promise<void> => {
  vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(price);
  for (const trade of await openTrades()) await positionMonitorService.checkPosition(trade);
};

const rowOf = async (id: string): Promise<TradeExecution | undefined> =>
  (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)))[0];

const quantitiesSentToMarket = (): string[] => submitOrder.mock.calls.map(([order]) => (order as { quantity: string }).quantity);

describe('exit of live trades that share one position on the exchange', () => {
  let wallet: Wallet;
  let paperWallet: Wallet;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await cleanupTables();
    vi.clearAllMocks();
    binancePriceStreamService.invalidateExecutionCache();
    vi.spyOn(positionMonitorService, 'updatePrice').mockResolvedValue(undefined);
    submitOrder.mockImplementation(async ({ quantity, side }: { quantity: string; side: string }) => ({
      orderId: `fill-${quantity}`, symbol: SYMBOL, side, type: 'MARKET', status: 'FILLED', price: '0', avgPrice: ENTRY_PRICE,
      origQty: quantity, executedQty: quantity, reduceOnly: true, time: Date.now(), updateTime: Date.now(),
    }));
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getOpenAlgoOrders.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [], assets: [], totalWalletBalance: '1000', availableBalance: '1000' });
    exchange.getAccountTrades.mockResolvedValue([]);
    exchange.cancelAlgoOrder.mockResolvedValue({});
    const { user } = await createAuthenticatedUser();
    wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'key', apiSecret: 'secret' });
    paperWallet = await createTestWallet({ userId: user.id, walletType: 'paper', initialBalance: '10000' });
  });

  const openTrade = (values: TradeValues, owner = wallet): Promise<TradeExecution> =>
    createTestTradeExecution({ userId: owner.userId, walletId: owner.id, symbol: SYMBOL, entryPrice: ENTRY_PRICE, quantity: FIRST_QUANTITY, ...values });

  const expectOpen = async (id: string): Promise<void> => {
    expect((await rowOf(id))?.status).toBe('open');
  };

  const expectClosedBy = async (id: string, field: Field): Promise<void> => {
    expect(await rowOf(id)).toMatchObject({ status: 'closed', exitReason: EXIT_REASON[field] });
  };

  describe.each<Side>(['LONG', 'SHORT'])('%s', (side) => {
    describe.each<Field>(['stopLoss', 'takeProfit'])('%s crossed', (field) => {
      const { price, crossedPrice } = legOf(side, field);

      describe.each([['tick', tick], ['poll', poll]] as const)('seen by %s', (_path, check) => {
        it.each([['conditional', ALGO_COLUMN], ['regular', REGULAR_COLUMN]] as const)(
          'leaves a trade with a %s order to the exchange and a trade with no price open',
          async (_kind, column) => {
            const onExchange = await openTrade({ side, [field]: price, [column[field]]: EXCHANGE_ORDER_ID });
            const withoutPrice = await openTrade({ side, quantity: SECOND_QUANTITY });

            await check(crossedPrice);

            expect(quantitiesSentToMarket()).toEqual([]);
            await expectOpen(onExchange.id);
            await expectOpen(withoutPrice.id);
          },
        );

        it('closes only the trade whose own price has no order', async () => {
          const onExchange = await openTrade({ side, [field]: price, [ALGO_COLUMN[field]]: EXCHANGE_ORDER_ID });
          const priceOnly = await openTrade({ side, quantity: SECOND_QUANTITY, [field]: price });
          const withoutPrice = await openTrade({ side });

          await check(crossedPrice);

          expect(quantitiesSentToMarket()).toEqual([SECOND_QUANTITY]);
          await expectClosedBy(priceOnly.id, field);
          await expectOpen(onExchange.id);
          await expectOpen(withoutPrice.id);
        });

        it('sends one exit for each of two trades whose own prices have no order', async () => {
          const first = await openTrade({ side, [field]: price });
          const second = await openTrade({ side, quantity: SECOND_QUANTITY, [field]: price });

          await check(crossedPrice);

          expect(quantitiesSentToMarket().sort()).toEqual([FIRST_QUANTITY, SECOND_QUANTITY]);
          await expectClosedBy(first.id, field);
          await expectClosedBy(second.id, field);
        });

        it('leaves open a trade whose own price is further away', async () => {
          const furtherPrice = String(crossedPrice + (crossedPrice - Number(price)));
          const crossed = await openTrade({ side, [field]: price });
          const notCrossed = await openTrade({ side, quantity: SECOND_QUANTITY, [field]: furtherPrice });

          await check(crossedPrice);

          expect(quantitiesSentToMarket()).toEqual([FIRST_QUANTITY]);
          await expectClosedBy(crossed.id, field);
          await expectOpen(notCrossed.id);
        });
      });

      it('closes every paper trade of the position on a tick, the one with no price included', async () => {
        const withPrice = await openTrade({ side, [field]: price }, paperWallet);
        const withoutPrice = await openTrade({ side, quantity: SECOND_QUANTITY }, paperWallet);

        await tick(crossedPrice);

        expect(submitOrder).not.toHaveBeenCalled();
        await expectClosedBy(withPrice.id, field);
        await expectClosedBy(withoutPrice.id, field);
      });

      it('closes only the paper trade with the price on a poll', async () => {
        const withPrice = await openTrade({ side, [field]: price }, paperWallet);
        const withoutPrice = await openTrade({ side, quantity: SECOND_QUANTITY }, paperWallet);

        await poll(crossedPrice);

        await expectClosedBy(withPrice.id, field);
        await expectOpen(withoutPrice.id);
      });
    });
  });

  it('closes a trade on its own target while the stop of another trade, held by the exchange, is crossed too', async () => {
    const stopInProfit = await openTrade({ stopLoss: '52000', stopLossAlgoId: EXCHANGE_ORDER_ID });
    const targetBelowIt = await openTrade({ quantity: SECOND_QUANTITY, takeProfit: '51000', stopLoss: '49000', stopLossAlgoId: '700002' });

    await tick(51_500);

    expect(quantitiesSentToMarket()).toEqual([SECOND_QUANTITY]);
    await expectClosedBy(targetBelowIt.id, 'takeProfit');
    await expectOpen(stopInProfit.id);
  });

  it.each([['live', 0], ['paper', 3]] as const)('reads the %s wallet once however many checks find a crossed price', async (kind, exits) => {
    const owner = kind === 'live' ? wallet : paperWallet;
    const trades = [
      await openTrade({ stopLoss: LOWER_LEG.price, stopLossAlgoId: EXCHANGE_ORDER_ID }, owner),
      await openTrade({ quantity: SECOND_QUANTITY }, owner),
    ];
    const executeExit = vi.spyOn(positionMonitorService, 'executeExit').mockResolvedValue(undefined);
    const select = vi.spyOn(getTestDatabase(), 'select');

    for (let check = 0; check < 3; check += 1) await positionMonitorService.checkPositionGroupByPrice(trades, LOWER_LEG.crossedPrice);

    expect(select).toHaveBeenCalledTimes(1);
    expect(executeExit).toHaveBeenCalledTimes(exits * trades.length);
  });

  describe.each<Field>(['stopLoss', 'takeProfit'])('after order sync removed a vanished %s', (field) => {
    const { price, crossedPrice } = legOf('LONG', field);

    const removeTheVanishedOrder = async (): Promise<string> => {
      const { id } = await openTrade({ [field]: price, [ALGO_COLUMN[field]]: EXCHANGE_ORDER_ID });
      exchange.getPositionsV3.mockResolvedValue([{
        symbol: SYMBOL, positionSide: 'BOTH', positionAmt: BOTH_QUANTITIES, entryPrice: ENTRY_PRICE, breakEvenPrice: ENTRY_PRICE, markPrice: ENTRY_PRICE,
        unRealizedProfit: '0', liquidationPrice: '0', notional: '400', isolatedMargin: '0', isolatedWallet: '0', updateTime: Date.now() - ONE_DAY_MS,
      }]);
      exchange.getAlgoOrder.mockResolvedValue({ algoId: Number(EXCHANGE_ORDER_ID), algoStatus: 'CANCELED', updateTime: Date.now() - ONE_DAY_MS });
      await openTrade({ quantity: SECOND_QUANTITY });
      await tick(50_500);
      await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
      expect(await rowOf(id)).toMatchObject({ [field]: null, [ALGO_COLUMN[field]]: null });
      return id;
    };

    it('sends no market exit at the old price', async () => {
      await removeTheVanishedOrder();

      await tick(crossedPrice);

      expect(submitOrder).not.toHaveBeenCalled();
      expect(await openTrades()).toHaveLength(2);
    });

    it('checks the trade without the old price on the next tick', async () => {
      const id = await removeTheVanishedOrder();
      const check = vi.spyOn(positionMonitorService, 'checkPositionGroupByPrice').mockResolvedValue(undefined);

      await tick(crossedPrice);

      const checked = check.mock.calls.flatMap(([trades]) => trades).find((trade) => trade.id === id);
      expect(checked).toMatchObject({ [field]: null, [ALGO_COLUMN[field]]: null });
    });
  });
});
