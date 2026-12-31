import type { WebsocketClient } from 'binance';
import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import type { FuturesAccountUpdate, FuturesAlgoOrderUpdate, FuturesOrderUpdate } from '../../services/user-stream/types';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const EXIT_PRICE = '110';
const GAIN_PER_UNIT = 10;
const STOP_PRICE = '95';
const TARGET_PRICE = '120';
const FEE = '0.0001';
const FIRST_FILL_TIME = 1_782_000_000_000;
const REDUCING_ORDER_ID = 912_345_670_003;
const SALE_FILL_TIME = FIRST_FILL_TIME + 1000;
const EXCHANGE_REFUSAL = 'Margin is insufficient.';
const SOLD = { side: 'SELL', quantity: '0.002', reduceOnly: true };

const rendererSocket = vi.hoisted(() => ({
  emitNotification: vi.fn(),
  emitPositionUpdate: vi.fn(),
  emitOrderUpdate: vi.fn(),
  emitOrderCancelled: vi.fn(),
  emitPositionClosed: vi.fn(),
  emitWalletUpdate: vi.fn(),
  emitRiskAlert: vi.fn(),
  emitTradeNotification: vi.fn(),
}));

vi.mock('../../services/websocket', () => ({ getWebSocketService: () => rendererSocket }));

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: 1 });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
}));

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { executeDebouncedSlTpUpdate } from '../../services/user-stream/debounced-sltp-update';
import { handleAccountUpdate } from '../../services/user-stream/handle-account-events';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';

interface Fill {
  filled: string;
  total?: string;
  status?: 'FILLED' | 'PARTIALLY_FILLED';
  orderId?: number;
  clientId?: string;
  algoId?: string | null;
  at?: number;
  reportedAt?: number;
}

const fillReport = ({ filled, total = filled, status = 'FILLED', orderId = REDUCING_ORDER_ID, clientId = 'x-app', algoId, at = FIRST_FILL_TIME }: Fill): FuturesOrderUpdate => ({
  e: 'ORDER_TRADE_UPDATE',
  E: at,
  T: at,
  o: {
    s: SYMBOL, c: clientId, S: 'SELL', o: 'MARKET', f: 'GTC', q: total, p: '0', ap: EXIT_PRICE, sp: '0', x: 'TRADE', X: status,
    i: orderId, l: filled, z: total, L: EXIT_PRICE, n: FEE, N: 'USDT', T: at, t: 1, rp: '0.01', ps: 'BOTH',
    ...(algoId ? { st: 'ALGO_CONDITION', si: Number(algoId) } : {}),
  },
});

const accountReport = (positionAmt: string, at = FIRST_FILL_TIME): FuturesAccountUpdate => ({
  e: 'ACCOUNT_UPDATE',
  E: at,
  T: at,
  a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: positionAmt, ep: ENTRY_PRICE, cr: '0', up: '0', mt: 'cross', iw: '0', ps: 'BOTH' }] },
});

type Reports = { account: () => Promise<void>; order: () => Promise<void> };

const deliveries = {
  'account report first': async ({ account, order }: Reports) => {
    await account();
    await order();
  },
  'order report first': async ({ account, order }: Reports) => {
    const positionRead = api.holdNextPositionRead();
    const orderHandled = order();
    await positionRead.reached;
    await account();
    positionRead.release();
    await orderHandled;
  },
  'both at once, account report ahead': async ({ account, order }: Reports) => {
    await Promise.all([account(), order()]);
  },
  'both at once, order report ahead': async ({ account, order }: Reports) => {
    await Promise.all([order(), account()]);
  },
} satisfies Record<string, (reports: Reports) => Promise<void>>;

const DELIVERIES = Object.keys(deliveries) as Array<keyof typeof deliveries>;

const openSizes = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'): number[] =>
  exchange.openAlgoOrders(type).map((order) => parseFloat(String(order.quantity))).sort();

const profitOf = (quantity: number, fees: number): number => Number((GAIN_PER_UNIT * quantity - fees).toFixed(6));

describe('what the stop or the target of an entry leaves on the exchange', () => {
  let stream: BinanceFuturesUserStreamService;
  let walletId: string;
  let userId: string;
  let resizes: Array<Promise<unknown>>;

  const openEntry = async (quantity: string, options: { isProtected?: boolean; openedAt?: Date } = {}): Promise<TradeExecution> => {
    const { isProtected = true, openedAt = new Date(FIRST_FILL_TIME) } = options;
    const place = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string) =>
      api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity, reduceOnly: true });
    const protection = isProtected
      ? { stopLoss: STOP_PRICE, takeProfit: TARGET_PRICE, stopLossAlgoId: place('STOP_MARKET', STOP_PRICE), takeProfitAlgoId: place('TAKE_PROFIT_MARKET', TARGET_PRICE) }
      : {};
    const entry = await createTestTradeExecution({ userId, walletId, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity, leverage: 1, ...protection });
    await getTestDatabase().update(tradeExecutions).set({ openedAt, entryFee: '0' }).where(eq(tradeExecutions.id, entry.id));
    return entry;
  };

  const readEntries = async () => {
    const rows = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, walletId)).orderBy(asc(tradeExecutions.openedAt));
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      quantity: parseFloat(row.quantity),
      partialProfit: Number(parseFloat(row.partialClosePnl ?? '0').toFixed(6)),
      profit: row.pnl === null ? null : Number(parseFloat(row.pnl).toFixed(6)),
    }));
  };

  const reports = (positionAmt: string, fill: Fill): Reports => {
    api.leaveOnExchange(positionAmt);
    return {
      account: () => handleAccountUpdate(stream, walletId, accountReport(positionAmt, fill.reportedAt ?? fill.at)),
      order: () => handleOrderUpdate(stream, walletId, fillReport(fill)),
    };
  };

  const settle = async (): Promise<void> => {
    await Promise.all(resizes);
    await Promise.all(vi.mocked(stream.closeResidualPosition).mock.results.map((result) => result.value as Promise<void>));
    await Promise.all(vi.mocked(stream.cancelPendingEntryOrders).mock.results.map((result) => result.value as Promise<void>));
  };

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    api.reset();
    resizes = [];
    vi.clearAllMocks();
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'closeResidualPosition');
    vi.spyOn(stream, 'cancelPendingEntryOrders');
    vi.spyOn(stream, 'scheduleDebouncedSlTpUpdate').mockImplementation((executionId, wallet, symbol) => {
      resizes.push(executeDebouncedSlTpUpdate({ ctx: stream, executionId, walletId: wallet, symbol }));
    });
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    userId = user.id;
    walletId = wallet.id;
    stream.connections.set(walletId, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient });
  });

  afterEach(async () => {
    try {
      await settle();
    } finally {
      stream.shutdown();
      vi.restoreAllMocks();
    }
  });

  const LEFTOVER_CLOSED = {
    type: 'warning',
    title: 'Leftover position closed',
    message: 'BTCUSDT: 0.002 was left on the exchange after the close. The app closed it with a market order.',
    translation: { key: 'leftoverClosed', params: { symbol: SYMBOL, quantity: '0.002' } },
  };

  const triggerReport = (algoId: string): FuturesAlgoOrderUpdate => ({
    e: 'ALGO_UPDATE',
    E: FIRST_FILL_TIME,
    T: FIRST_FILL_TIME + 5,
    o: {
      aid: Number(algoId), caid: 'x-app', at: 'CONDITIONAL', s: SYMBOL, S: 'SELL', o: 'STOP_MARKET', ps: 'BOTH', f: 'GTC', q: '0.003', X: 'TRIGGERED',
      ai: String(REDUCING_ORDER_ID), ap: '0', aq: '0.003', tp: STOP_PRICE, p: '0', wt: 'CONTRACT_PRICE', R: true, cp: false, pP: false,
    },
  });

  const notices = () => rendererSocket.emitNotification.mock.calls.map(([, notice]) => notice as unknown);

  const leaveTwoAfterThree = (entry: TradeExecution, fill: Partial<Fill> = {}): Reports =>
    reports('0.002', { filled: '0.003', algoId: entry.stopLossAlgoId, ...fill });

  const deliverOwnExit = async (pair: Reports, delivery: keyof typeof deliveries = 'account report first'): Promise<void> => {
    await deliveries[delivery](pair);
    await settle();
  };

  const expectTheRestOpenAndProtected = async (entry: TradeExecution, quantity = 0.002): Promise<void> => {
    expect(api.marketOrdersReceived()).toEqual([]);
    expect(await readEntries()).toContainEqual(expect.objectContaining({ id: entry.id, status: 'open', quantity }));
    expect(openSizes('STOP_MARKET')).toEqual([quantity]);
    expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([quantity]);
  };

  const openAnotherEntry = (status: 'open' | 'pending', side: 'LONG' | 'SHORT' = 'LONG') =>
    createTestTradeExecution({ userId, walletId, symbol: SYMBOL, side, entryPrice: ENTRY_PRICE, quantity: '0.002', leverage: 1 })
      .then((other) => getTestDatabase().update(tradeExecutions).set({ status }).where(eq(tradeExecutions.id, other.id)));

  type SaleRequest = Parameters<typeof api.apiClient.submitNewOrder>[0];

  const onEverySale = (answer: (request: SaleRequest, submit: () => Promise<unknown>) => Promise<unknown>) => {
    const submit = api.apiClient.submitNewOrder.bind(api.apiClient);
    return vi.spyOn(api.apiClient, 'submitNewOrder').mockImplementation((async (request: SaleRequest) => answer(request, () => submit(request))) as typeof submit);
  };

  describe.each([
    ['stop', (entry: TradeExecution) => entry.stopLossAlgoId],
    ['target', (entry: TradeExecution) => entry.takeProfitAlgoId],
  ])('own %s that filled the whole entry', (_leg, algoOf) => {
    it.each(DELIVERIES)('sells the rest once, closes the trade and warns once, with %s', async (delivery) => {
      const entry = await openEntry('0.003');

      await deliverOwnExit(leaveTwoAfterThree(entry, { algoId: algoOf(entry) }), delivery);

      expect(api.marketOrdersReceived()).toEqual([SOLD]);
      expect(await readEntries()).toEqual([
        { id: entry.id, status: 'closed', quantity: 0.003, partialProfit: 0, profit: profitOf(0.003, 0.0001) },
      ]);
      expect(notices()).toEqual([LEFTOVER_CLOSED]);
      expect([...openSizes('STOP_MARKET'), ...openSizes('TAKE_PROFIT_MARKET')]).toEqual([]);
    });

    it.each(['before', 'after'])('recognizes the order when its trigger report arrives %s the fill', async (arrival) => {
      const entry = await openEntry('0.003');
      const algoId = algoOf(entry) ?? '';
      const trigger = () => handleAlgoOrderUpdate(stream, walletId, triggerReport(algoId));

      if (arrival === 'before') await trigger();
      await deliverOwnExit(leaveTwoAfterThree(entry, { algoId }));
      if (arrival === 'after') await trigger();

      expect(api.marketOrdersReceived()).toEqual([SOLD]);
      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'closed', quantity: 0.003 }]);
    });
  });

  it.each(['account report first', 'fill first'])('books one exit and one notice when the sale reports itself before it is answered, %s', async (order) => {
    const entry = await openEntry('0.003');
    onEverySale(async ({ newClientOrderId }, submit) => {
      const answer = await submit();
      const own = reports('0', { filled: '0.002', orderId: REDUCING_ORDER_ID + 1, clientId: newClientOrderId ?? '', at: SALE_FILL_TIME });
      await deliveries[order === 'fill first' ? 'both at once, order report ahead' : 'account report first'](own);
      return answer;
    });

    await deliverOwnExit(leaveTwoAfterThree(entry));

    expect(api.marketOrdersReceived()).toEqual([SOLD]);
    expect(await readEntries()).toEqual([
      { id: entry.id, status: 'closed', quantity: 0.003, partialProfit: 0, profit: profitOf(0.003, 0.0001) },
    ]);
    expect(notices()).toEqual([LEFTOVER_CLOSED]);
    expect(rendererSocket.emitPositionClosed).toHaveBeenCalledTimes(1);
  });

  it.each(['account report first', 'both at once, order report ahead'] as const)('ignores the reports of the sale that arrive after the trade closed, %s', async (delivery) => {
    const entry = await openEntry('0.003');
    const sale = onEverySale((_request, submit) => submit());
    await deliverOwnExit(leaveTwoAfterThree(entry));
    const clientId = sale.mock.calls[0]?.[0].newClientOrderId ?? '';

    await deliveries[delivery](reports('0', { filled: '0.002', orderId: REDUCING_ORDER_ID + 1, clientId, at: SALE_FILL_TIME }));
    await settle();

    expect(api.marketOrdersReceived()).toEqual([SOLD]);
    expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'closed', quantity: 0.003, profit: profitOf(0.003, 0.0001) }]);
    expect(notices()).toEqual([LEFTOVER_CLOSED]);
  });

  it('looks an unanswered sale up by its client id and never sends a second one', async () => {
    const entry = await openEntry('0.003');
    const sale = onEverySale(async (_request, submit) => {
      await submit();
      throw Object.assign(new Error('Timeout waiting for response from backend server. Send status unknown; execution status unknown.'), { code: -1007 });
    });
    const lookup = vi.spyOn(api.apiClient, 'getOrder').mockResolvedValue({ status: 'FILLED' } as never);

    await deliverOwnExit(leaveTwoAfterThree(entry));

    expect(lookup.mock.calls[0]?.[0]).toEqual({ symbol: SYMBOL, origClientOrderId: sale.mock.calls[0]?.[0].newClientOrderId });
    expect(api.marketOrdersReceived()).toEqual([SOLD]);
    expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'closed' }]);
    expect(notices()).toEqual([LEFTOVER_CLOSED]);
  });

  it('keeps the trade open when an accepted sale is never confirmed as filled, and sends no second one', async () => {
    const entry = await openEntry('0.003');
    const sale = onEverySale(async () => ({ orderId: 1, symbol: SYMBOL, status: 'NEW', clientOrderId: 'x', executedQty: '0' }));
    vi.spyOn(api.apiClient, 'getOrder').mockResolvedValue({ status: 'NEW' } as never);

    await deliverOwnExit(leaveTwoAfterThree(entry));

    expect(sale).toHaveBeenCalledTimes(1);
    expect(notices()).toMatchObject([{ title: 'Leftover position not closed' }]);
    await expectTheRestOpenAndProtected(entry);
  });

  it('keeps the trade open and protected and says why when the exchange refuses the sale', async () => {
    const entry = await openEntry('0.003');
    api.refuseMarketOrders(Object.assign(new Error(EXCHANGE_REFUSAL), { code: -2019 }));

    await deliverOwnExit(leaveTwoAfterThree(entry));

    expect(notices()).toEqual([
      {
        type: 'warning',
        title: 'Leftover position not closed',
        message: 'BTCUSDT: 0.002 was left on the exchange after the close. The market order to close it was refused: Margin is insufficient.',
        translation: { key: 'leftoverNotClosed', params: { symbol: SYMBOL, quantity: '0.002', reason: EXCHANGE_REFUSAL } },
      },
    ]);
    await expectTheRestOpenAndProtected(entry);
  });

  it('puts the target cancelled at the trigger back when the rest stays open', async () => {
    const entry = await openEntry('0.003');
    api.refuseMarketOrders(Object.assign(new Error(EXCHANGE_REFUSAL), { code: -2019 }));
    await handleAlgoOrderUpdate(stream, walletId, triggerReport(entry.stopLossAlgoId ?? ''));
    await exchange.client.cancelAlgoOrder(entry.stopLossAlgoId ?? '');
    expect(openSizes('TAKE_PROFIT_MARKET')).toEqual([]);

    await deliverOwnExit(leaveTwoAfterThree(entry));

    await expectTheRestOpenAndProtected(entry);
  });

  describe('sells nothing and keeps the rest open and protected', () => {
    it.each(['x-app', 'web_reduction'])('when the owner reduced the position with an order named %s', async (clientId) => {
      const entry = await openEntry('0.003');
      await deliverOwnExit(reports('0.002', { filled: '0.003', clientId }));
      await expectTheRestOpenAndProtected(entry);
    });

    it('when the owner reduces the position after a stop triggered', async () => {
      const entry = await openEntry('0.003');
      await handleAlgoOrderUpdate(stream, walletId, triggerReport(entry.stopLossAlgoId ?? ''));
      await deliverOwnExit(reports('0.002', { filled: '0.003' }));
      expect(api.marketOrdersReceived()).toEqual([]);
      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.002 }]);
    });

    it.each(DELIVERIES)('when the linked target was smaller than the entry, with %s', async (delivery) => {
      const entry = await openEntry('0.005');
      await deliverOwnExit(reports('0.002', { filled: '0.003', algoId: entry.takeProfitAlgoId }), delivery);
      await expectTheRestOpenAndProtected(entry);
    });

    it('when a linked target smaller than the entry filled in two parts', async () => {
      const entry = await openEntry('0.005');
      const algoId = entry.takeProfitAlgoId;
      await deliverOwnExit(reports('0.003', { filled: '0.002', status: 'PARTIALLY_FILLED', algoId }));
      await deliverOwnExit(reports('0.002', { filled: '0.001', total: '0.003', algoId, at: FIRST_FILL_TIME + 1 }));
      await expectTheRestOpenAndProtected(entry);
    });

    it('when only the last part of the order was seen', async () => {
      const entry = await openEntry('0.003');
      await deliverOwnExit(leaveTwoAfterThree(entry, { filled: '0.001', total: '0.003' }));
      await expectTheRestOpenAndProtected(entry);
    });

    it('when the stored size may already carry the fill', async () => {
      const entry = await openEntry('0.002');
      await deliverOwnExit(leaveTwoAfterThree(entry));
      await expectTheRestOpenAndProtected(entry);
    });

    it('when the fill does not name its algo order', async () => {
      const entry = await openEntry('0.003');
      await deliverOwnExit(leaveTwoAfterThree(entry, { algoId: null }));
      await expectTheRestOpenAndProtected(entry);
    });

    it('when the account report never arrives', async () => {
      const entry = await openEntry('0.003');
      await leaveTwoAfterThree(entry).order();
      await settle();
      await expectTheRestOpenAndProtected(entry);
    });

    it('when another entry of the symbol is waiting to be filled', async () => {
      const entry = await openEntry('0.003');
      await openAnotherEntry('pending');
      await deliverOwnExit(leaveTwoAfterThree(entry));
      await expectTheRestOpenAndProtected(entry);
    });

    it('when another entry of the symbol is open on the other side', async () => {
      const entry = await openEntry('0.003');
      await openAnotherEntry('open', 'SHORT');
      await deliverOwnExit(leaveTwoAfterThree(entry));
      await expectTheRestOpenAndProtected(entry);
    });

    it('when the size on the exchange changed since the report', async () => {
      const entry = await openEntry('0.003');
      const pair = leaveTwoAfterThree(entry);
      api.leaveOnExchange('0.004');
      await deliverOwnExit(pair);
      await expectTheRestOpenAndProtected(entry);
    });

    it.each([
      ['the exchange still answers with the size before it', '0.002'],
      ['the exchange answers with that size too', '0.004'],
    ])('when a later account report shows another size and %s', async (_answer, heldOnRead) => {
      await handleAccountUpdate(stream, walletId, accountReport('0.005', FIRST_FILL_TIME - 1000));
      const entry = await openEntry('0.003');
      const { account, order } = leaveTwoAfterThree(entry);
      await account();
      await handleAccountUpdate(stream, walletId, accountReport('0.004', FIRST_FILL_TIME + 1));
      api.leaveOnExchange(heldOnRead);
      await order();
      await settle();
      expect(api.marketOrdersReceived()).toEqual([]);
      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open' }]);
    });

    it('when no account report tells the size right after the fill', async () => {
      await handleAccountUpdate(stream, walletId, accountReport('0.002', FIRST_FILL_TIME - 60_000));
      const entry = await openEntry('0.003');
      const { order } = leaveTwoAfterThree(entry);
      await order();
      await settle();
      await expectTheRestOpenAndProtected(entry);
    });

    it('when the second read of the exchange is refused', async () => {
      const entry = await openEntry('0.003');
      const { account, order } = leaveTwoAfterThree(entry);
      await account();
      vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValue(new Error('Exchange did not answer'));
      await order();
      await settle();
      await expectTheRestOpenAndProtected(entry);
    });
  });

  describe('reduction by hand while an entry still carries the reason of an earlier trigger', () => {
    const rememberTrigger = (entry: TradeExecution) =>
      getTestDatabase().update(tradeExecutions).set({ exitReason: 'STOP_LOSS' }).where(eq(tradeExecutions.id, entry.id));

    it('is booked on the oldest entry, not on the one that triggered', async () => {
      const oldest = await openEntry('0.003', { openedAt: new Date(FIRST_FILL_TIME - 60_000) });
      const triggered = await openEntry('0.002');
      await rememberTrigger(triggered);

      await deliverOwnExit(reports('0.002', { filled: '0.003' }));

      expect(await readEntries()).toMatchObject([
        { id: oldest.id, status: 'closed', quantity: 0.003 },
        { id: triggered.id, status: 'open', quantity: 0.002 },
      ]);
    });

    it('is named after its price, not after the trigger', async () => {
      const entry = await openEntry('0.003');
      await rememberTrigger(entry);

      await deliverOwnExit(reports('0', { filled: '0.003' }));

      const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, entry.id));
      expect(row).toMatchObject({ status: 'closed', exitReason: 'TAKE_PROFIT' });
    });
  });

  describe('check that runs after a trigger', () => {
    const verify = (entry: TradeExecution): Promise<void> =>
      stream.verifyAlgoFillProcessed({ walletId, executionId: entry.id, symbol: SYMBOL, side: 'LONG', openedAt: FIRST_FILL_TIME, exitReason: 'TAKE_PROFIT' });

    beforeEach(() => {
      api.recordClosingTrade({ side: 'SELL', price: EXIT_PRICE, quantity: '0.003', realizedPnl: '0.03', commission: FEE });
    });

    it('keeps the rest of the trade open and protected', async () => {
      const entry = await openEntry('0.005');
      await deliverOwnExit(reports('0.002', { filled: '0.003', algoId: entry.takeProfitAlgoId }));

      await verify(entry);

      await expectTheRestOpenAndProtected(entry);
    });

    it('closes a trade whose fill was missed while another entry keeps the position open', async () => {
      const entry = await openEntry('0.003');
      await openAnotherEntry('open');
      api.leaveOnExchange('0.002');

      await verify(entry);

      expect((await readEntries()).find(({ id }) => id === entry.id)).toMatchObject({ status: 'closed' });
    });

    it('closes nothing while the exchange does not answer', async () => {
      const entry = await openEntry('0.003');
      const read = vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValue(new Error('Exchange did not answer'));
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      try {
        await verify(entry);
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }

      expect(read).toHaveBeenCalled();
      expect(await readEntries()).toMatchObject([{ id: entry.id, status: 'open', quantity: 0.003 }]);
    });
  });
});
