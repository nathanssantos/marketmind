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
import { positionMonitorService } from '../../services/position-monitor';
import { PositionSyncService } from '../../services/position-sync/position-sync';
import { runStartupAudit } from '../../services/startup-audit';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.003';
const ENTRY_PRICE = '50000';
const PRICE_BETWEEN = 50_500;
const ONE_DAY_MS = 86_400_000;
const STOP_ID = '700001';
const TARGET_ID = '700002';
const OTHER_ID = '700003';
const ORDER_NOT_FOUND = Object.assign(new Error('Order does not exist.'), { code: -2013 });

const priceStream = binancePriceStreamService as unknown as {
  lastPositionCheck: Map<string, number>;
  processPriceUpdate: (update: PriceUpdate) => Promise<void>;
};

const LEGS = {
  stopLoss: { price: '49000.00000000', algoColumn: 'stopLossAlgoId', orderColumn: 'stopLossOrderId', id: STOP_ID, crossedPrice: 48_000 },
  takeProfit: { price: '52000.00000000', algoColumn: 'takeProfitAlgoId', orderColumn: 'takeProfitOrderId', id: TARGET_ID, crossedPrice: 53_000 },
} as const;

type Field = keyof typeof LEGS;
type Link = 'conditional' | 'regular';

const openAlgoOrder = (algoId: string, type: string, triggerPrice: string) => ({
  algoId: Number(algoId), symbol: SYMBOL, side: 'SELL', orderType: type, type, triggerPrice, quantity: QUANTITY, reduceOnly: true, algoStatus: 'NEW',
});

const tick = async (price: number): Promise<void> => {
  priceStream.lastPositionCheck.clear();
  await priceStream.processPriceUpdate({ symbol: SYMBOL, price, timestamp: Date.now(), marketType: 'FUTURES' });
};

const poll = async (price: number): Promise<void> => {
  vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(price);
  const trades = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.status, 'open'));
  for (const trade of trades) await positionMonitorService.checkPosition(trade).catch(() => undefined);
};

const rowOf = async (id: string): Promise<TradeExecution | undefined> =>
  (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)))[0];

const change = async (id: string, values: Partial<TradeExecution>): Promise<void> => {
  await getTestDatabase().update(tradeExecutions).set(values).where(eq(tradeExecutions.id, id));
};

const letTheExchangeHold = (positionAmt: string): void => {
  exchange.getPositionsV3.mockResolvedValue([{
    symbol: SYMBOL, positionSide: 'BOTH', positionAmt, entryPrice: ENTRY_PRICE, breakEvenPrice: ENTRY_PRICE, markPrice: ENTRY_PRICE,
    unRealizedProfit: '0', liquidationPrice: '0', notional: '150', isolatedMargin: '0', isolatedWallet: '0', updateTime: Date.now() - ONE_DAY_MS,
  }]);
};

const letTheLinkReadAs = (link: Link, status: string, { updateTime = Date.now(), executedQty = '0' } = {}): void => {
  if (link === 'conditional') exchange.getAlgoOrder.mockImplementation(async ({ algoId }: { algoId: number }) => ({ algoId, algoStatus: status, updateTime }));
  else exchange.getOrder.mockImplementation(async ({ orderId }: { orderId: number }) => ({ orderId, symbol: SYMBOL, status, executedQty, updateTime }));
};

describe('startup audit of an open live trade whose stop or target ended on the exchange', () => {
  let wallet: Wallet;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    binancePriceStreamService.invalidateExecutionCache();
    vi.spyOn(positionMonitorService, 'updatePrice').mockResolvedValue(undefined);
    submitOrder.mockRejectedValue(new Error('the test exchange fills nothing'));
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [], assets: [], totalWalletBalance: '1000', availableBalance: '1000' });
    exchange.getAccountTrades.mockResolvedValue([]);
    exchange.getOpenAlgoOrders.mockResolvedValue([]);
    exchange.cancelAlgoOrder.mockResolvedValue({});
    letTheExchangeHold(QUANTITY);
    const { user } = await createAuthenticatedUser();
    wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'key', apiSecret: 'secret' });
  });

  const openTrade = (values: Partial<Parameters<typeof createTestTradeExecution>[0]>): Promise<TradeExecution> =>
    createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY, ...values });

  const openTradeLinkedBy = async (link: Link, field: Field): Promise<TradeExecution> => {
    const other: Field = field === 'stopLoss' ? 'takeProfit' : 'stopLoss';
    exchange.getOpenAlgoOrders.mockResolvedValue([
      openAlgoOrder(LEGS[other].id, other === 'stopLoss' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET', LEGS[other].price),
    ]);
    return openTrade({
      [field]: LEGS[field].price,
      [link === 'conditional' ? LEGS[field].algoColumn : LEGS[field].orderColumn]: LEGS[field].id,
      [other]: LEGS[other].price,
      [LEGS[other].algoColumn]: LEGS[other].id,
    });
  };

  const audit = async (dryRun = false) => {
    const [summary] = await runStartupAudit({ walletId: wallet.id, checks: ['protection'], dryRun });
    expect(summary?.errors).toEqual([]);
    return summary;
  };

  const linkedAs = (link: Link, field: Field) => ({
    status: 'open',
    [field]: LEGS[field].price,
    [link === 'conditional' ? LEGS[field].algoColumn : LEGS[field].orderColumn]: LEGS[field].id,
  });

  const expectNoMarketExitAt = async (price: number): Promise<void> => {
    await tick(price);
    await poll(price);
    expect(submitOrder).not.toHaveBeenCalled();
  };

  describe.each<Field>(['stopLoss', 'takeProfit'])('the %s', (field) => {
    const other: Field = field === 'stopLoss' ? 'takeProfit' : 'stopLoss';
    const gone = { [field]: null, [LEGS[field].algoColumn]: null, [LEGS[field].orderColumn]: null };

    it.each<[string, Link, () => void]>([
      ['a conditional order cancelled after the app started', 'conditional', () => letTheLinkReadAs('conditional', 'CANCELED')],
      ['a conditional order expired after the app started', 'conditional', () => letTheLinkReadAs('conditional', 'EXPIRED')],
      ['a regular order cancelled', 'regular', () => letTheLinkReadAs('regular', 'CANCELED')],
      ['a regular order cancelled before the app started', 'regular', () => letTheLinkReadAs('regular', 'CANCELED', { updateTime: Date.now() - ONE_DAY_MS })],
      ['a regular order the exchange no longer knows', 'regular', () => exchange.getOrder.mockRejectedValue(ORDER_NOT_FOUND)],
    ])('goes away with its price and causes no market exit: %s', async (_case, link, letTheExchangeReport) => {
      const { id } = await openTradeLinkedBy(link, field);
      await tick(PRICE_BETWEEN);
      letTheExchangeReport();

      const summary = await audit();

      expect(summary?.fixed).toBe(1);
      expect(await rowOf(id)).toMatchObject({ status: 'open', ...gone, [other]: LEGS[other].price, [LEGS[other].algoColumn]: LEGS[other].id });
      await expectNoMarketExitAt(LEGS[field].crossedPrice);
    });

    it.each<[string, Link, () => void]>([
      ['a conditional order that filled', 'conditional', () => letTheLinkReadAs('conditional', 'FINISHED')],
      ['a conditional order that triggered', 'conditional', () => letTheLinkReadAs('conditional', 'TRIGGERED')],
      ['a conditional order cancelled before the app started', 'conditional', () => letTheLinkReadAs('conditional', 'CANCELED', { updateTime: Date.now() - ONE_DAY_MS })],
      ['a conditional order that cannot be read', 'conditional', () => exchange.getAlgoOrder.mockRejectedValue(new Error('socket hang up'))],
      ['a regular order that filled', 'regular', () => letTheLinkReadAs('regular', 'FILLED', { executedQty: QUANTITY })],
      ['a regular order cancelled after it filled in part', 'regular', () => letTheLinkReadAs('regular', 'CANCELED', { executedQty: '0.001' })],
      ['a regular order still open', 'regular', () => letTheLinkReadAs('regular', 'NEW')],
      ['a regular order that cannot be read', 'regular', () => exchange.getOrder.mockRejectedValue(new Error('socket hang up'))],
    ])('keeps its id and its price and causes no market exit: %s', async (_case, link, letTheExchangeReport) => {
      const { id } = await openTradeLinkedBy(link, field);
      letTheExchangeReport();

      const summary = await audit();

      expect(summary?.fixed).toBe(0);
      expect(await rowOf(id)).toMatchObject(linkedAs(link, field));
      await expectNoMarketExitAt(LEGS[field].crossedPrice);
    });

    it('is reported and not written by a dry run', async () => {
      const { id } = await openTradeLinkedBy('conditional', field);
      letTheLinkReadAs('conditional', 'CANCELED');

      const summary = await audit(true);

      expect(summary?.fixed).toBe(1);
      expect(await rowOf(id)).toMatchObject(linkedAs('conditional', field));
    });

    it('stays when another order replaces the ended one while the audit reads it', async () => {
      const { id } = await openTradeLinkedBy('conditional', field);
      exchange.getAlgoOrder.mockImplementation(async ({ algoId }: { algoId: number }) => {
        await change(id, { [LEGS[field].algoColumn]: OTHER_ID });
        return { algoId, algoStatus: 'CANCELED', updateTime: Date.now() };
      });

      const summary = await audit();

      expect(summary?.fixed).toBe(0);
      expect(await rowOf(id)).toMatchObject({ [field]: LEGS[field].price, [LEGS[field].algoColumn]: OTHER_ID });
    });

    it('keeps its price in the history of a trade that closes while the audit reads the order', async () => {
      const { id } = await openTradeLinkedBy('conditional', field);
      exchange.getAlgoOrder.mockImplementation(async ({ algoId }: { algoId: number }) => {
        await change(id, { status: 'closed', closedAt: new Date() });
        return { algoId, algoStatus: 'CANCELED', updateTime: Date.now() };
      });

      await audit();

      expect(await rowOf(id)).toMatchObject({ status: 'closed', [field]: LEGS[field].price });
    });

    it('stays while the trade also names an order that is still open', async () => {
      const { id } = await openTradeLinkedBy('conditional', field);
      await change(id, { [LEGS[field].orderColumn]: OTHER_ID });
      exchange.getOpenAlgoOrders.mockResolvedValue([
        openAlgoOrder(LEGS[field].id, field === 'stopLoss' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET', LEGS[field].price),
        openAlgoOrder(LEGS[other].id, other === 'stopLoss' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET', LEGS[other].price),
      ]);
      letTheLinkReadAs('regular', 'CANCELED');

      await audit();

      expect(await rowOf(id)).toMatchObject(linkedAs('conditional', field));
    });

    it('stays when its regular id names a conditional order that is still open', async () => {
      const { id } = await openTradeLinkedBy('regular', field);
      exchange.getOpenAlgoOrders.mockResolvedValue([
        openAlgoOrder(LEGS[field].id, field === 'stopLoss' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET', LEGS[field].price),
      ]);
      exchange.getOrder.mockRejectedValue(ORDER_NOT_FOUND);

      await audit();

      expect(await rowOf(id)).toMatchObject(linkedAs('regular', field));
    });

    it('does not close another trade of the same position from a cached price after the audit removed it', async () => {
      const twice = String(parseFloat(QUANTITY) * 2);
      letTheExchangeHold(twice);
      await openTrade({ [field]: LEGS[field].price, [LEGS[field].algoColumn]: LEGS[field].id });
      await openTrade({});
      await tick(PRICE_BETWEEN);
      letTheLinkReadAs('conditional', 'CANCELED');

      await audit();

      await expectNoMarketExitAt(LEGS[field].crossedPrice);
    });

    it('leaves the close of a filled order to position sync, which books the price of the fill', async () => {
      const { id } = await openTradeLinkedBy('conditional', field);
      letTheLinkReadAs('conditional', 'FINISHED');
      await audit();
      exchange.getPositionsV3.mockResolvedValue([]);
      const fill = { symbol: SYMBOL, positionSide: 'BOTH', qty: QUANTITY, commission: '0.05', commissionAsset: 'USDT', time: Date.now(), maker: false };
      exchange.getAccountTrades.mockResolvedValue([
        { ...fill, id: 1, orderId: 1, side: 'BUY', price: ENTRY_PRICE, realizedPnl: '0' },
        { ...fill, id: 2, orderId: 2, side: 'SELL', price: LEGS[field].price, realizedPnl: '1' },
      ]);

      const synced = await new PositionSyncService().syncWallet(wallet);

      expect(synced.errors).toEqual([]);
      const closed = await rowOf(id);
      expect(closed?.status).toBe('closed');
      expect(parseFloat(closed?.exitPrice ?? '0')).toBe(parseFloat(LEGS[field].price));
    });

    it('does cause a market exit by tick and by poll when a crossed price has no order', async () => {
      await openTrade({ [field]: LEGS[field].price });

      await tick(LEGS[field].crossedPrice);
      expect(submitOrder).toHaveBeenCalledTimes(1);
      await poll(LEGS[field].crossedPrice);
      expect(submitOrder).toHaveBeenCalledTimes(2);
    });
  });
});
