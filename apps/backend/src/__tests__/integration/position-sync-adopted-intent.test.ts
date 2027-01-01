import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, type NewOrder, type Wallet } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const exchange = {
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAllOpenOrders: vi.fn(),
  getOpenAlgoOrders: vi.fn(),
  getAccountTrades: vi.fn(),
  getAlgoOrder: vi.fn(),
};
const emitRiskAlert = vi.fn();
const emitPositionUpdate = vi.fn();
const orderBook = createFakeFuturesExchange();

vi.mock('../../services/binance/binance-futures-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-futures-client')>()),
  createBinanceFuturesClient: () => exchange,
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof orderBook.clientFor>[0]) => orderBook.clientFor(wallet),
}));

vi.mock('../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([['BTCUSDT', { tickSize: 0.1, stepSize: 0.001 }]]),
  }),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => ({ emitRiskAlert, emitPositionUpdate: (...update: unknown[]) => emitPositionUpdate(...update), emitOrderUpdate: vi.fn(), emitWalletUpdate: vi.fn() }),
}));

import { MAX_OLDER_TRADE_PAGES, TRADES_PER_PAGE } from '../../services/position-sync/position-opening-order';
import { PositionSyncService } from '../../services/position-sync/position-sync';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.003';
const POSITION_ENTRY_PRICE = '50000';
const LEVERAGE = 10;
const MINUTE = 60_000;
const OPENING_ORDER_ID = '912345670001';
const UNRELATED_ORDER_ID = '912345670002';
const HAND_PLACED_ORDER_ID = '912345670009';
const OPENING_LEVELS = { stopLossIntent: '48000', takeProfitIntent: '53000' };
const UNRELATED_LEVELS = { stopLossIntent: '41000', takeProfitIntent: '44000' };

interface Fill {
  orderId: string;
  side: 'BUY' | 'SELL';
  minutesAgo: number;
  quantity?: string;
  positionSide?: 'BOTH' | 'LONG' | 'SHORT';
}

interface PositionOnExchange {
  positionAmt?: string;
  positionSide?: 'BOTH' | 'LONG' | 'SHORT';
  markPrice?: string;
}

const createLiveFuturesWallet = async (): Promise<Wallet> => {
  const { user } = await createAuthenticatedUser();
  return createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
};

const recordOrder = async (wallet: Wallet, order: Partial<NewOrder> & { orderId: string; minutesAgo: number }): Promise<void> => {
  const { minutesAgo, ...columns } = order;
  await getTestDatabase().insert(orders).values({
    userId: wallet.userId,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'BUY',
    type: 'LIMIT',
    price: POSITION_ENTRY_PRICE,
    origQty: QUANTITY,
    executedQty: '0',
    status: 'NEW',
    marketType: 'FUTURES',
    protectionMode: 'OCO',
    createdAt: new Date(Date.now() - minutesAgo * MINUTE),
    ...columns,
  });
};

const positionRow = ({ positionAmt = QUANTITY, positionSide = 'BOTH', markPrice = POSITION_ENTRY_PRICE }: PositionOnExchange = {}) => ({
  symbol: SYMBOL,
  positionSide,
  positionAmt,
  entryPrice: POSITION_ENTRY_PRICE,
  markPrice,
  unRealizedProfit: '0',
  liquidationPrice: '41000',
  isolatedMargin: '0',
  notional: '150',
  isolatedWallet: '0',
  updateTime: 0,
});

const tradeRow = ({ orderId, side, minutesAgo, quantity = QUANTITY, positionSide = 'BOTH' }: Fill, id: number) => ({
  symbol: SYMBOL,
  id,
  orderId: Number(orderId),
  side,
  positionSide,
  price: POSITION_ENTRY_PRICE,
  qty: quantity,
  realizedPnl: '0',
  quoteQty: '150',
  commission: '0.05',
  commissionAsset: 'USDT',
  time: Date.now() - minutesAgo * MINUTE,
  buyer: side === 'BUY',
  maker: false,
});

const letTheExchangeHoldAPositionOpenedBy = (fills: Fill[], position: PositionOnExchange = {}): void => {
  exchange.getPositionsV3.mockResolvedValue([positionRow(position)]);
  exchange.getAccountTrades.mockResolvedValue(fills.map((fill, index) => tradeRow(fill, index + 1)));
};

const recordOpeningOrder = (wallet: Wallet, columns: Partial<NewOrder> = {}): Promise<void> =>
  recordOrder(wallet, { orderId: OPENING_ORDER_ID, minutesAgo: 10, type: 'MARKET', status: 'FILLED', executedQty: QUANTITY, ...OPENING_LEVELS, ...columns });

const adopt = async (wallet: Wallet): Promise<void> => {
  const result = await new PositionSyncService().syncWallet(wallet);
  expect(result.errors).toEqual([]);
};

const protectionAlerts = (): string[] =>
  emitRiskAlert.mock.calls.filter(([, alert]) => alert.type === 'ENTRY_PROTECTION_FAILED').map(([, alert]) => alert.message);

const triggersOnTheExchange = () => ({
  stopLoss: orderBook.openAlgoOrders('STOP_MARKET').map((order) => parseFloat(order.triggerPrice ?? '0')),
  takeProfit: orderBook.openAlgoOrders('TAKE_PROFIT_MARKET').map((order) => parseFloat(order.triggerPrice ?? '0')),
});

const readAdopted = async (walletId: string) => {
  const open = (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId))).filter((row) => row.status === 'open');
  expect(open).toHaveLength(1);
  return { stopLoss: open[0]?.stopLoss ?? null, takeProfit: open[0]?.takeProfit ?? null };
};

const readIntents = async (orderId: string) => {
  const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
  return { stopLoss: parseFloat(order?.stopLossIntent ?? '0'), takeProfit: parseFloat(order?.takeProfitIntent ?? '0') };
};

const expectAdoptedWithoutProtection = async (wallet: Wallet): Promise<void> => {
  expect(triggersOnTheExchange()).toEqual({ stopLoss: [], takeProfit: [] });
  expect(await readAdopted(wallet.id)).toEqual({ stopLoss: null, takeProfit: null });
};

describe('stop loss and take profit of a position that position sync adopts', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.resetAllMocks();
    orderBook.reset();
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [], assets: [] });
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getOpenAlgoOrders.mockResolvedValue([]);
  });

  it('come from the app order that opened it', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOrder(wallet, { orderId: OPENING_ORDER_ID, minutesAgo: 1, type: 'MARKET', status: 'FILLED', executedQty: QUANTITY, ...OPENING_LEVELS });
    letTheExchangeHoldAPositionOpenedBy([{ orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 1 }]);

    await adopt(wallet);

    expect(triggersOnTheExchange()).toEqual({ stopLoss: [48000], takeProfit: [53000] });
    const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
    expect(emitPositionUpdate).toHaveBeenLastCalledWith(wallet.id, stored);
  });

  it('are not taken from an app order that was cancelled days ago', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOrder(wallet, { orderId: UNRELATED_ORDER_ID, minutesAgo: 5 * 24 * 60, status: 'CANCELED', ...UNRELATED_LEVELS });
    letTheExchangeHoldAPositionOpenedBy([{ orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 1 }]);

    await adopt(wallet);

    await expectAdoptedWithoutProtection(wallet);
  });

  it('are not taken from an app order that still rests unfilled, and that order keeps its own levels', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOrder(wallet, { orderId: UNRELATED_ORDER_ID, minutesAgo: 10, ...UNRELATED_LEVELS });
    letTheExchangeHoldAPositionOpenedBy([{ orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 1 }]);

    await adopt(wallet);

    await expectAdoptedWithoutProtection(wallet);
    expect(await readIntents(UNRELATED_ORDER_ID)).toEqual({ stopLoss: 41000, takeProfit: 44000 });
  });

  it('are not taken from an app order whose own position is already closed', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOrder(wallet, { orderId: UNRELATED_ORDER_ID, minutesAgo: 60, status: 'FILLED', executedQty: QUANTITY, ...UNRELATED_LEVELS });
    const closed = await createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG' });
    await getTestDatabase()
      .update(tradeExecutions)
      .set({ status: 'closed', entryOrderId: UNRELATED_ORDER_ID, closedAt: new Date() })
      .where(eq(tradeExecutions.id, closed.id));
    letTheExchangeHoldAPositionOpenedBy([
      { orderId: UNRELATED_ORDER_ID, side: 'BUY', minutesAgo: 59 },
      { orderId: HAND_PLACED_ORDER_ID, side: 'SELL', minutesAgo: 30 },
      { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 1 },
    ]);

    await adopt(wallet);

    await expectAdoptedWithoutProtection(wallet);
  });

  it('come from the app order that opened it even when a newer app order still rests unfilled', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOrder(wallet, { orderId: OPENING_ORDER_ID, minutesAgo: 10, type: 'MARKET', status: 'FILLED', executedQty: QUANTITY, ...OPENING_LEVELS });
    await recordOrder(wallet, { orderId: UNRELATED_ORDER_ID, minutesAgo: 1, ...UNRELATED_LEVELS });
    letTheExchangeHoldAPositionOpenedBy([{ orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10 }]);

    await adopt(wallet);

    expect(triggersOnTheExchange()).toEqual({ stopLoss: [48000], takeProfit: [53000] });
  });

  it('come from the order whose first trade left zero when it filled in several trades and was added to by hand', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([
      { orderId: UNRELATED_ORDER_ID, side: 'BUY', minutesAgo: 60, quantity: '0.3' },
      { orderId: UNRELATED_ORDER_ID, side: 'SELL', minutesAgo: 50, quantity: '0.3' },
      { orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10, quantity: '0.1' },
      { orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10, quantity: '0.2' },
      { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 1, quantity: '0.4' },
    ], { positionAmt: '0.7' });

    await adopt(wallet);

    expect(triggersOnTheExchange()).toEqual({ stopLoss: [48000], takeProfit: [53000] });
  });

  it('are not taken from an app order that only added to a position opened by hand', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([
      { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 20, quantity: '0.1' },
      { orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10, quantity: '0.2' },
    ], { positionAmt: '0.3' });

    await adopt(wallet);

    await expectAdoptedWithoutProtection(wallet);
  });

  it('do not reach past a zero that float subtraction misses', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet, { orderId: UNRELATED_ORDER_ID, ...UNRELATED_LEVELS });
    letTheExchangeHoldAPositionOpenedBy([
      { orderId: UNRELATED_ORDER_ID, side: 'BUY', minutesAgo: 60, quantity: '0.7' },
      { orderId: HAND_PLACED_ORDER_ID, side: 'SELL', minutesAgo: 50, quantity: '0.7' },
      { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 10, quantity: '0.1' },
      { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 9, quantity: '0.1' },
      { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 8, quantity: '0.1' },
      { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 7, quantity: '0.7' },
    ], { positionAmt: '1.0' });

    await adopt(wallet);

    await expectAdoptedWithoutProtection(wallet);
  });

  it('come from the order whose trade crossed zero and opened the new side with the remainder', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([
      { orderId: HAND_PLACED_ORDER_ID, side: 'SELL', minutesAgo: 30, quantity: '0.002' },
      { orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10, quantity: '0.005' },
    ]);

    await adopt(wallet);

    expect(triggersOnTheExchange()).toEqual({ stopLoss: [48000], takeProfit: [53000] });
  });

  it('come from the opening order of that position side in hedge mode', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([
      { orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10, positionSide: 'LONG' },
      { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 1, positionSide: 'SHORT' },
    ], { positionSide: 'LONG' });

    await adopt(wallet);

    expect(triggersOnTheExchange()).toEqual({ stopLoss: [48000], takeProfit: [53000] });
  });

  it.each([
    ['the app order that placed the opening order', HAND_PLACED_ORDER_ID, { stopLoss: [48000], takeProfit: [53000] }],
    ['nobody when the app order placed another order', '912345670010', { stopLoss: [], takeProfit: [] }],
    ['nobody when the app order still rests', '', { stopLoss: [], takeProfit: [] }],
  ])('come, for a conditional entry, from %s', async (_source, actualOrderId, triggers) => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet, { type: 'STOP_MARKET', status: 'NEW', executedQty: '0' });
    exchange.getAlgoOrder.mockResolvedValue({ algoId: Number(OPENING_ORDER_ID), actualOrderId });
    letTheExchangeHoldAPositionOpenedBy([{ orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 1 }]);

    await adopt(wallet);

    expect(triggersOnTheExchange()).toEqual(triggers);
  });

  it('are not placed when the trades cannot be read', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([]);
    exchange.getAccountTrades.mockRejectedValue(new Error('exchange unavailable'));

    await adopt(wallet);

    await expectAdoptedWithoutProtection(wallet);
  });

  it('are not placed when the trades read do not reach the opening of the position', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([{ orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10, quantity: '0.001' }]);

    await adopt(wallet);

    await expectAdoptedWithoutProtection(wallet);
  });

  it('are not placed when the position changed while its trades were read', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([{ orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10 }]);
    exchange.getPositionsV3.mockResolvedValueOnce([positionRow()]).mockResolvedValue([positionRow({ positionAmt: '0.009' })]);

    await adopt(wallet);

    await expectAdoptedWithoutProtection(wallet);
  });

  it('need no trade of the account when no app order on the symbol carries levels', async () => {
    const wallet = await createLiveFuturesWallet();
    letTheExchangeHoldAPositionOpenedBy([{ orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 1 }]);

    await adopt(wallet);

    expect(exchange.getAccountTrades).not.toHaveBeenCalled();
    await expectAdoptedWithoutProtection(wallet);
  });

  describe('when the opening trade is older than the most recent page of trades', () => {
    const answerTradesByPage = (olderPages: number): void => {
      const laterFill = { orderId: HAND_PLACED_ORDER_ID, side: 'BUY', minutesAgo: 5, quantity: '0.001' } as const;
      const trades = [
        tradeRow({ orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 60 }, 1),
        ...Array.from({ length: TRADES_PER_PAGE * olderPages + 1 }, (_unused, index) => tradeRow(laterFill, index + 2)),
      ];
      const positionAmt = trades.reduce((total, trade) => total + parseFloat(trade.qty), 0).toFixed(3);
      exchange.getPositionsV3.mockResolvedValue([positionRow({ positionAmt })]);
      exchange.getAccountTrades.mockImplementation(async ({ startTime, fromId, limit }: { startTime?: number; fromId?: number; limit: number }) => {
        if (startTime === undefined && fromId === undefined) return trades.slice(-limit);
        return trades.filter((trade) => trade.id >= (fromId ?? 0)).slice(0, limit);
      });
    };

    it.each([1, 2])('come from it after reading %i older pages', async (olderPages) => {
      const wallet = await createLiveFuturesWallet();
      await recordOpeningOrder(wallet);
      answerTradesByPage(olderPages);

      await adopt(wallet);

      expect(triggersOnTheExchange()).toEqual({ stopLoss: [48000], takeProfit: [53000] });
    });

    it('are not placed when it is older than the pages the app is willing to read', async () => {
      const wallet = await createLiveFuturesWallet();
      await recordOpeningOrder(wallet);
      answerTradesByPage(MAX_OLDER_TRADE_PAGES + 1);

      await adopt(wallet);

      expect(exchange.getAccountTrades).toHaveBeenCalledTimes(1 + MAX_OLDER_TRADE_PAGES);
      await expectAdoptedWithoutProtection(wallet);
    });
  });

  it('are removed from the order row once both were placed', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([{ orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10 }]);

    await adopt(wallet);

    expect(await readIntents(OPENING_ORDER_ID)).toEqual({ stopLoss: 0, takeProfit: 0 });
    expect(protectionAlerts()).toEqual([]);
  });

  it('keep the refused leg on the order row and tell the user the reason of the exchange', async () => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet);
    letTheExchangeHoldAPositionOpenedBy([{ orderId: OPENING_ORDER_ID, side: 'BUY', minutesAgo: 10 }]);
    orderBook.rejectNewOrders(new Error('Order would immediately trigger.'), 'STOP_MARKET');

    await adopt(wallet);

    expect(triggersOnTheExchange()).toEqual({ stopLoss: [], takeProfit: [53000] });
    expect(await readIntents(OPENING_ORDER_ID)).toEqual({ stopLoss: 48000, takeProfit: 0 });
    expect(protectionAlerts()).toEqual([expect.stringMatching(/^Stop loss was not placed: .*Order would immediately trigger\./)]);
  });

  it.each([
    { positionAmt: QUANTITY, side: 'BUY' as const, leg: 'Stop loss', markPrice: '47000', levels: OPENING_LEVELS, placed: { stopLoss: [], takeProfit: [53000] }, stored: { stopLoss: null, takeProfit: '53000.00000000' }, kept: { stopLoss: 48000, takeProfit: 0 } },
    { positionAmt: QUANTITY, side: 'BUY' as const, leg: 'Take profit', markPrice: '54000', levels: OPENING_LEVELS, placed: { stopLoss: [48000], takeProfit: [] }, stored: { stopLoss: '48000.00000000', takeProfit: null }, kept: { stopLoss: 0, takeProfit: 53000 } },
    { positionAmt: `-${QUANTITY}`, side: 'SELL' as const, leg: 'Stop loss', markPrice: '54000', levels: { stopLossIntent: '53000', takeProfitIntent: '48000' }, placed: { stopLoss: [], takeProfit: [48000] }, stored: { stopLoss: null, takeProfit: '48000.00000000' }, kept: { stopLoss: 53000, takeProfit: 0 } },
  ])('leave out the $leg of a $side entry already on the wrong side of $markPrice and say so', async ({ positionAmt, side, leg, markPrice, levels, placed, stored, kept }) => {
    const wallet = await createLiveFuturesWallet();
    await recordOpeningOrder(wallet, { side, ...levels });
    letTheExchangeHoldAPositionOpenedBy([{ orderId: OPENING_ORDER_ID, side, minutesAgo: 10 }], { positionAmt, markPrice });

    await adopt(wallet);

    expect(triggersOnTheExchange()).toEqual(placed);
    expect(await readAdopted(wallet.id)).toEqual(stored);
    expect(await readIntents(OPENING_ORDER_ID)).toEqual(kept);
    expect(protectionAlerts()).toEqual([expect.stringContaining(`${leg} was not placed: its level`)]);
  });
});
