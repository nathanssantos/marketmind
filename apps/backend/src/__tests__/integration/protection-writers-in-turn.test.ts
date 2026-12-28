import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import type { FuturesAlgoOrderParams } from '../../exchange';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const exchange = createFakeFuturesExchange();
const turns = vi.hoisted(() => ({ onAsked: (): void => undefined }));

vi.mock('../../services/protection-turn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/protection-turn')>();
  return {
    ...actual,
    withProtectionTurn: <T>(executionId: string, work: () => Promise<T>): Promise<T> => {
      const running = actual.withProtectionTurn(executionId, work);
      turns.onAsked();
      return running;
    },
  };
});

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

vi.mock('../../services/websocket', () => {
  const webSocketService = new Proxy({}, {
    get: (_target, property) => (typeof property === 'string' && property.startsWith('emit') ? () => undefined : undefined),
  });
  return { getWebSocketService: () => webSocketService };
});

import { binanceFuturesUserStreamService as stream } from '../../services/binance-futures-user-stream';
import { cancelAllProtectionOrders } from '../../services/protection-orders';
import { positionMonitorService } from '../../services/position-monitor';
import { checkMicroTrailing } from '../../services/scalping/micro-trailing';
import { applyStopLossUpdate } from '../../services/trailing-stop-apply';
import type { ProtectionResizeOutcome } from '../../services/user-stream/debounced-sltp-update';
import { closeExecutionAndBroadcast } from '../../services/wallet-broadcast';

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '100';
const SIZE = '0.003';
const GROWN_SIZE = '0.005';
const HAND = { stopLoss: 97, takeProfit: 125 } as const;
const LATER_HAND = { stopLoss: 98, takeProfit: 130 } as const;
const TRAILED_STOP = 99;

const LEGS = [
  { field: 'stopLoss', idColumn: 'stopLossAlgoId', orderType: 'STOP_MARKET', level: 95 },
  { field: 'takeProfit', idColumn: 'takeProfitAlgoId', orderType: 'TAKE_PROFIT_MARKET', level: 120 },
] as const;
const [STOP, TARGET] = LEGS;

type Leg = (typeof LEGS)[number];

const place = ({ orderType }: Pick<Leg, 'orderType'>, level: number, quantity: string) =>
  exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: orderType, triggerPrice: String(level), quantity, reduceOnly: true });

const holdNextAnswer = (orderType: FuturesAlgoOrderParams['type']) => {
  const submit = exchange.client.submitAlgoOrder;
  let reach: () => void = () => undefined;
  let release: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let isHeld = false;
  vi.spyOn(exchange.client, 'submitAlgoOrder').mockImplementation(async (params) => {
    const order = await submit(params);
    if (params.type === orderType && !isHeld) {
      isHeld = true;
      reach();
      await released;
    }
    return order;
  });
  return { reached, release };
};

const finishedOrWaitingItsTurn = <T>(change: () => Promise<T>): { change: Promise<T>; settled: Promise<unknown> } => {
  const asked = new Promise<void>((resolve) => {
    turns.onAsked = resolve;
  });
  const running = change();
  return { change: running, settled: Promise.race([running, asked]) };
};

describe('changes of the stop and target of one live trade at the same time', () => {
  let wallet: Wallet;
  let caller: ReturnType<typeof createAuthenticatedCaller>;
  let execution: TradeExecution;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    caller = createAuthenticatedCaller(user, session);
    const { id } = await createTestTradeExecution({
      userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: SIZE, status: 'open', marketType: 'FUTURES',
      stopLoss: String(STOP.level), takeProfit: String(TARGET.level),
      stopLossAlgoId: place(STOP, STOP.level, SIZE).algoId, takeProfitAlgoId: place(TARGET, TARGET.level, SIZE).algoId,
    });
    execution = await readRow(id);
    stream.invalidateWalletCache(wallet.id);
  });

  afterEach(() => {
    turns.onAsked = () => undefined;
    stream.stop();
    vi.restoreAllMocks();
  });

  const readRow = async (id: string): Promise<TradeExecution> => {
    const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id));
    if (!row) throw new Error(`Execution ${id} not found`);
    return row;
  };

  const growPosition = () => getTestDatabase().update(tradeExecutions).set({ quantity: GROWN_SIZE }).where(eq(tradeExecutions.id, execution.id));

  const resize = (): Promise<ProtectionResizeOutcome> =>
    (stream as unknown as { resizeProtection: (...args: unknown[]) => Promise<ProtectionResizeOutcome> })
      .resizeProtection(execution.id, wallet.id, SYMBOL, {}, ['STOP_LOSS', 'TAKE_PROFIT']);

  const moveByHand = ({ field }: Leg, price: number) => caller.trading.updateTradeExecutionSLTP({ id: execution.id, [field]: price });

  const trail = () => applyStopLossUpdate(execution, TRAILED_STOP, STOP.level);

  const close = async (asRead: TradeExecution) => {
    const { stopLossAlgoId, takeProfitAlgoId } = asRead;
    await cancelAllProtectionOrders({ wallet, symbol: SYMBOL, marketType: 'FUTURES', stopLossAlgoId, takeProfitAlgoId });
    return closeExecutionAndBroadcast(asRead, { exitPrice: 101, exitReason: 'MANUAL', exitSource: 'MANUAL', pnl: 0, pnlPercent: 0 });
  };

  const expectOneOrderPerLeg = async (levels: { stopLoss?: number; takeProfit?: number }, quantity: string): Promise<void> => {
    const row = await readRow(execution.id);
    for (const { field, idColumn, orderType, level } of LEGS) {
      const wanted = levels[field] ?? level;
      const onTheExchange = exchange.openAlgoOrders(orderType);
      expect(onTheExchange.map((order) => [order.algoId, Number(order.triggerPrice), order.quantity])).toEqual([[row[idColumn], wanted, quantity]]);
      expect(Number(row[field])).toBe(wanted);
    }
  };

  describe.each(LEGS)('on the $field', (leg) => {
    it('a resize that starts during a hand move keeps the new level and covers the new size', async () => {
      const answer = holdNextAnswer(leg.orderType);
      const moving = moveByHand(leg, HAND[leg.field]);
      await answer.reached;
      await growPosition();
      const resizing = finishedOrWaitingItsTurn(resize);
      await resizing.settled;
      answer.release();
      await Promise.all([moving, resizing.change]);

      await expectOneOrderPerLeg({ [leg.field]: HAND[leg.field] }, GROWN_SIZE);
    });

    it('a hand move that starts during a resize wins', async () => {
      await growPosition();
      const answer = holdNextAnswer(leg.orderType);
      const resizing = resize();
      await answer.reached;
      const moving = finishedOrWaitingItsTurn(() => moveByHand(leg, HAND[leg.field]));
      await moving.settled;
      answer.release();
      await Promise.all([resizing, moving.change]);

      await expectOneOrderPerLeg({ [leg.field]: HAND[leg.field] }, GROWN_SIZE);
    });

    it('the last of two quick hand moves wins', async () => {
      const answer = holdNextAnswer(leg.orderType);
      const first = moveByHand(leg, HAND[leg.field]);
      await answer.reached;
      const second = finishedOrWaitingItsTurn(() => moveByHand(leg, LATER_HAND[leg.field]));
      await second.settled;
      answer.release();
      await Promise.all([first, second.change]);

      await expectOneOrderPerLeg({ [leg.field]: LATER_HAND[leg.field] }, SIZE);
    });

    it('the X during a hand move leaves no order', async () => {
      const answer = holdNextAnswer(leg.orderType);
      const moving = moveByHand(leg, HAND[leg.field]);
      await answer.reached;
      const removing = finishedOrWaitingItsTurn(() => caller.trading.cancelIndividualProtectionOrder({ executionIds: [execution.id], type: leg.field }));
      await removing.settled;
      answer.release();
      await Promise.all([moving, removing.change]);

      expect(exchange.openAlgoOrders(leg.orderType)).toEqual([]);
      expect(await readRow(execution.id)).toMatchObject({ [leg.field]: null, [leg.idColumn]: null });
    });

    it('a hand move replaces the order another writer linked while it was being placed', async () => {
      const answer = holdNextAnswer(leg.orderType);
      const moving = moveByHand(leg, HAND[leg.field]);
      await answer.reached;
      await getTestDatabase().update(tradeExecutions).set({ [leg.idColumn]: place(leg, leg.level, SIZE).algoId }).where(eq(tradeExecutions.id, execution.id));
      answer.release();
      await moving;

      await expectOneOrderPerLeg({ [leg.field]: HAND[leg.field] }, SIZE);
    });

    it('a close during a hand move does not wait for it, and leaves no order', async () => {
      const answer = holdNextAnswer(leg.orderType);
      const moving = moveByHand(leg, HAND[leg.field]).catch((error: unknown) => error);
      await answer.reached;

      expect(await close(execution)).toMatchObject({ closed: true });
      answer.release();

      expect(await moving).toBeInstanceOf(Error);
      expect([...exchange.openAlgoOrders('STOP_MARKET'), ...exchange.openAlgoOrders('TAKE_PROFIT_MARKET')]).toEqual([]);
      expect(await readRow(execution.id)).toMatchObject({ status: 'closed', stopLossAlgoId: null, takeProfitAlgoId: null });
    });

    it('a close that read the trade before a hand move cancels the order the move placed', async () => {
      await moveByHand(leg, HAND[leg.field]);

      await close(execution);

      await vi.waitFor(() => expect([...exchange.openAlgoOrders('STOP_MARKET'), ...exchange.openAlgoOrders('TAKE_PROFIT_MARKET')]).toEqual([]));
    });

    it('a close during a resize leaves no order', async () => {
      await growPosition();
      const answer = holdNextAnswer(leg.orderType);
      const resizing = resize();
      await answer.reached;

      await close(execution);
      answer.release();
      await resizing;

      expect([...exchange.openAlgoOrders('STOP_MARKET'), ...exchange.openAlgoOrders('TAKE_PROFIT_MARKET')]).toEqual([]);
      expect(await readRow(execution.id)).toMatchObject({ status: 'closed', stopLossAlgoId: null, takeProfitAlgoId: null });
    });
  });

  it('a resize that starts during a trailing move keeps the trailed level and covers the new size', async () => {
    const answer = holdNextAnswer(STOP.orderType);
    const trailing = trail();
    await answer.reached;
    await growPosition();
    const resizing = finishedOrWaitingItsTurn(resize);
    await resizing.settled;
    answer.release();

    expect(await trailing).toBe(true);
    await resizing.change;
    await expectOneOrderPerLeg({ stopLoss: TRAILED_STOP }, GROWN_SIZE);
  });

  it('a trailing move computed before a resize is dropped', async () => {
    await growPosition();
    const answer = holdNextAnswer(STOP.orderType);
    const resizing = resize();
    await answer.reached;
    const trailing = finishedOrWaitingItsTurn(trail);
    await trailing.settled;
    answer.release();
    await resizing;

    expect(await trailing.change).toBe(false);
    await expectOneOrderPerLeg({}, GROWN_SIZE);
  });

  it('a trailing move that waits for a hand move is dropped', async () => {
    const answer = holdNextAnswer(STOP.orderType);
    const moving = moveByHand(STOP, HAND.stopLoss);
    await answer.reached;
    const trailing = finishedOrWaitingItsTurn(trail);
    await trailing.settled;
    answer.release();
    await moving;

    expect(await trailing.change).toBe(false);
    await expectOneOrderPerLeg({ stopLoss: HAND.stopLoss }, SIZE);
  });

  it('a trailing move computed before a hand move that ended is dropped', async () => {
    await moveByHand(STOP, HAND.stopLoss);

    expect(await trail()).toBe(false);
    await expectOneOrderPerLeg({ stopLoss: HAND.stopLoss }, SIZE);
  });

  it('a hand move that starts during a trailing move wins', async () => {
    const answer = holdNextAnswer(STOP.orderType);
    const trailing = trail();
    await answer.reached;
    const moving = finishedOrWaitingItsTurn(() => moveByHand(STOP, HAND.stopLoss));
    await moving.settled;
    answer.release();
    await Promise.all([trailing, moving.change]);

    await expectOneOrderPerLeg({ stopLoss: HAND.stopLoss }, SIZE);
  });

  it('a hand move that starts during a micro trailing move wins', async () => {
    const answer = holdNextAnswer(STOP.orderType);
    const trailing = checkMicroTrailing(SYMBOL, Number(ENTRY_PRICE), { walletId: wallet.id, userId: wallet.userId, microTrailingTicks: 2 }, {
      activePositions: new Map([[SYMBOL, execution.id]]),
      lastTrailingUpdate: new Map(),
      trailingInFlight: new Set(),
      trailingErrorCount: new Map(),
      symbolTickSizes: new Map(),
    });
    await answer.reached;
    const moving = finishedOrWaitingItsTurn(() => moveByHand(STOP, HAND.stopLoss));
    await moving.settled;
    answer.release();
    await Promise.all([trailing, moving.change]);

    await expectOneOrderPerLeg({ stopLoss: HAND.stopLoss }, SIZE);
  });

  it('a hand move that starts while a missing stop is being added wins', async () => {
    await caller.trading.cancelIndividualProtectionOrder({ executionIds: [execution.id], type: 'stopLoss' });
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(Number(ENTRY_PRICE));
    const answer = holdNextAnswer(STOP.orderType);
    const adding = caller.autoTrading.recoverUnprotectedPosition({ executionId: execution.id });
    await answer.reached;
    const moving = finishedOrWaitingItsTurn(() => moveByHand(STOP, HAND.stopLoss));
    await moving.settled;
    answer.release();
    await Promise.all([adding, moving.change]);

    await expectOneOrderPerLeg({ stopLoss: HAND.stopLoss }, SIZE);
  });

  it('a close during a trailing move leaves no order', async () => {
    const answer = holdNextAnswer(STOP.orderType);
    const trailing = trail();
    await answer.reached;
    await close(execution);
    answer.release();

    expect(await trailing).toBe(false);
    expect(exchange.openAlgoOrders(STOP.orderType)).toEqual([]);
  });
});
