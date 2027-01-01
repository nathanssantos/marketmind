import type { USDMClient } from 'binance';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FuturesAlgoOrderParams } from '../../exchange/futures-client';
import { binanceApiCache } from '../../services/binance/binance-api-cache';
import { cancelFuturesAlgoOrder, submitFuturesAlgoOrder } from '../../services/binance/binance-futures-orders';

type Answer = 'ANSWERS' | 'NEVER_ANSWERS' | 'TIMES_OUT_ON_THE_EXCHANGE' | 'LOSES_THE_CONNECTION' | 'REFUSES';

interface Request {
  answer: Answer;
  reachesTheBook?: boolean;
  reachesTheBookAfterMs?: number;
}

interface BookOrder {
  algoId: number;
  clientAlgoId: string;
  symbol: string;
  side: string;
  orderType: string;
  quantity: string;
  triggerPrice: string;
  algoStatus: string;
}

const LONG_ENOUGH_FOR_EVERY_LIMIT_MS = 120_000;
const FIRST_ALGO_ID = 7001;
const NOT_FOUND = { code: -2013, message: 'Order does not exist.' };
const REFUSED = { code: -2021, message: 'Order would immediately trigger.' };

const STOP: FuturesAlgoOrderParams = { symbol: 'BTCUSDT', side: 'SELL', type: 'STOP_MARKET', quantity: '0.010', triggerPrice: '49000', reduceOnly: true };
const ENTRY: FuturesAlgoOrderParams = { symbol: 'BTCUSDT', side: 'BUY', type: 'STOP_MARKET', quantity: '0.010', triggerPrice: '51000' };

const fakeExchange = () => {
  const book: BookOrder[] = [];
  const submits: Request[] = [];
  const cancels: Request[] = [];
  const sentClientIds: string[] = [];
  let lookupsFail = false;
  let cancelsSent = 0;

  const working = () => book.filter((order) => order.algoStatus === 'NEW');
  const answer = async <T>(request: Request, result: T): Promise<T> => {
    if (request.answer === 'NEVER_ANSWERS') return new Promise<T>(() => {});
    if (request.answer === 'TIMES_OUT_ON_THE_EXCHANGE') throw { code: -1007, message: 'Timeout waiting for response from backend server. Send status unknown; execution status unknown.' };
    if (request.answer === 'LOSES_THE_CONNECTION') throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    if (request.answer === 'REFUSES') throw REFUSED;
    return result;
  };

  const client = {
    submitNewAlgoOrder: async (params: Record<string, string>) => {
      const request = submits.shift() ?? { answer: 'ANSWERS', reachesTheBook: true };
      sentClientIds.push(params['clientAlgoId'] ?? '');
      const order: BookOrder = {
        algoId: FIRST_ALGO_ID + sentClientIds.length - 1, clientAlgoId: params['clientAlgoId'] ?? '', symbol: params['symbol'] ?? '',
        side: params['side'] ?? '', orderType: params['type'] ?? '', quantity: params['quantity'] ?? '', triggerPrice: params['triggerPrice'] ?? '', algoStatus: 'NEW',
      };
      if (request.reachesTheBookAfterMs !== undefined) setTimeout(() => book.push(order), request.reachesTheBookAfterMs);
      else if (request.reachesTheBook) book.push(order);
      return answer(request, order);
    },
    cancelAlgoOrder: async ({ algoId }: { algoId: number }) => {
      cancelsSent += 1;
      const request = cancels.shift() ?? { answer: 'ANSWERS', reachesTheBook: true };
      const order = working().find((candidate) => candidate.algoId === algoId);
      if (request.reachesTheBook) {
        if (!order) throw { code: -2011, message: 'Unknown order sent.' };
        order.algoStatus = 'CANCELED';
      }
      return answer(request, { algoId });
    },
    getAlgoOrder: async ({ algoId, clientAlgoId }: { algoId?: number; clientAlgoId?: string }) => {
      if (lookupsFail) throw new Error('No answer');
      const order = book.find((candidate) => candidate.algoId === algoId || candidate.clientAlgoId === clientAlgoId);
      if (!order) throw NOT_FOUND;
      return order;
    },
    getOpenAlgoOrders: async () => working(),
  };

  return {
    client: client as unknown as USDMClient,
    nextSubmits: (...requests: Request[]) => submits.push(...requests),
    nextCancels: (...requests: Request[]) => cancels.push(...requests),
    failLookups: () => { lookupsFail = true; },
    setStatus: (status: string) => book.forEach((order) => { order.algoStatus = status; }),
    workingAlgoIds: () => working().map((order) => String(order.algoId)),
    sentClientIds: () => sentClientIds,
    cancelsSent: () => cancelsSent,
  };
};

const settle = async <T>(call: Promise<T>): Promise<{ result?: T; error?: unknown }> => {
  let outcome: { result?: T; error?: unknown } | undefined;
  void call.then((result) => { outcome = { result }; }, (error: unknown) => { outcome = { error }; });
  await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_EVERY_LIMIT_MS);
  if (!outcome) throw new Error('The call never settled');
  return outcome;
};

const LONGER_THAN_THE_WAIT_MS = 60_000;
const SHORTER_THAN_THE_WAIT_MS = 15_000;
const TIME_BETWEEN_FAILING_CALLS_MS = 1_000;

const keepTheNetworkDown = (forMs: number): void => {
  const callsThatFail = setInterval(() => binanceApiCache.markNetworkOutage({ code: 'ECONNRESET' }), TIME_BETWEEN_FAILING_CALLS_MS);
  setTimeout(() => clearInterval(callsThatFail), forMs);
};

const UNKNOWN_OUTCOMES: Answer[] = ['NEVER_ANSWERS', 'TIMES_OUT_ON_THE_EXCHANGE', 'LOSES_THE_CONNECTION'];

describe('an algo order request whose outcome is unknown', () => {
  let exchange: ReturnType<typeof fakeExchange>;

  beforeEach(() => {
    vi.useFakeTimers();
    exchange = fakeExchange();
  });

  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_EVERY_LIMIT_MS);
    expect(binanceApiCache.isOutage()).toBe(false);
    vi.useRealTimers();
  });

  describe('a stop', () => {
    it.each(UNKNOWN_OUTCOMES)('is taken from the exchange when the submit %s and the order is there', async (answer) => {
      exchange.nextSubmits({ answer, reachesTheBook: true });

      const { result } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));

      expect(result?.algoId).toBe(String(FIRST_ALGO_ID));
      expect(exchange.sentClientIds()).toHaveLength(1);
      expect(exchange.workingAlgoIds()).toEqual([result?.algoId]);
    });

    it.each(UNKNOWN_OUTCOMES)('is placed once more with the same client id when the submit %s and the order is not there', async (answer) => {
      exchange.nextSubmits({ answer });

      const { result } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));

      const [first, second, ...others] = exchange.sentClientIds();
      expect(first).not.toBe('');
      expect(second).toBe(first);
      expect(others).toHaveLength(0);
      expect(exchange.workingAlgoIds()).toEqual([result?.algoId]);
    });

    it('is not placed again when it reaches the exchange after the first look', async () => {
      const afterTheFirstLook = 11_500;
      exchange.nextSubmits({ answer: 'NEVER_ANSWERS', reachesTheBookAfterMs: afterTheFirstLook });

      const { result } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));

      expect(exchange.sentClientIds()).toHaveLength(1);
      expect(exchange.workingAlgoIds()).toEqual([result?.algoId]);
    });

    it('is left alone once when both submits end on the exchange', async () => {
      const duringTheSecondSubmit = 14_500;
      const whileTheSecondWaitsForItsAnswer: Request = { answer: 'NEVER_ANSWERS', reachesTheBook: true };
      exchange.nextSubmits({ answer: 'NEVER_ANSWERS', reachesTheBookAfterMs: duringTheSecondSubmit }, whileTheSecondWaitsForItsAnswer);

      const { result } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));

      expect(exchange.sentClientIds()).toHaveLength(2);
      expect(exchange.workingAlgoIds()).toEqual([result?.algoId]);
      expect(exchange.cancelsSent()).toBe(1);
    });

    it('is never placed blindly when the exchange cannot be asked', async () => {
      exchange.nextSubmits({ answer: 'NEVER_ANSWERS', reachesTheBook: true });
      exchange.failLookups();

      const { error } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));

      expect(error).toBeInstanceOf(Error);
      expect(exchange.sentClientIds()).toHaveLength(1);
    });

    it('goes out once more when the network comes back within the wait', async () => {
      exchange.nextSubmits({ answer: 'LOSES_THE_CONNECTION' });
      keepTheNetworkDown(SHORTER_THAN_THE_WAIT_MS);

      const { result } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));

      expect(exchange.sentClientIds()).toHaveLength(2);
      expect(exchange.workingAlgoIds()).toEqual([result?.algoId]);
    });

    it('fails with the first error and is not sent again when the network stays down', async () => {
      exchange.nextSubmits({ answer: 'LOSES_THE_CONNECTION' });
      keepTheNetworkDown(LONGER_THAN_THE_WAIT_MS);

      const { error } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));

      expect(error).toMatchObject({ message: 'socket hang up' });
      expect(exchange.sentClientIds()).toHaveLength(1);
      expect(exchange.workingAlgoIds()).toEqual([]);
    });

    it('is not placed again after a refusal', async () => {
      exchange.nextSubmits({ answer: 'REFUSES' });

      const { error } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));

      expect(error).toEqual(REFUSED);
      expect(exchange.sentClientIds()).toHaveLength(1);
    });

    it('is reported as failed when the order found was rejected', async () => {
      exchange.nextSubmits({ answer: 'NEVER_ANSWERS', reachesTheBook: true });
      const submitted = submitFuturesAlgoOrder(exchange.client, STOP);
      await vi.advanceTimersByTimeAsync(0);
      expect(exchange.workingAlgoIds()).toHaveLength(1);
      exchange.setStatus('REJECTED');

      const { error } = await settle(submitted);

      expect(error).toBeInstanceOf(Error);
      expect(exchange.sentClientIds()).toHaveLength(1);
    });
  });

  it('never places an entry order twice', async () => {
    exchange.nextSubmits({ answer: 'NEVER_ANSWERS' });

    const { error } = await settle(submitFuturesAlgoOrder(exchange.client, ENTRY));

    expect(error).toBeInstanceOf(Error);
    expect(exchange.sentClientIds()).toHaveLength(1);
  });

  describe('a cancel', () => {
    const workingStop = async (): Promise<string> => {
      const { result } = await settle(submitFuturesAlgoOrder(exchange.client, STOP));
      return result!.algoId;
    };

    it.each(UNKNOWN_OUTCOMES)('is done when the request %s and the order is no longer working', async (answer) => {
      const algoId = await workingStop();
      exchange.nextCancels({ answer, reachesTheBook: true });

      expect(await settle(cancelFuturesAlgoOrder(exchange.client, algoId))).toEqual({ result: undefined });

      expect(exchange.workingAlgoIds()).toEqual([]);
      expect(exchange.cancelsSent()).toBe(1);
    });

    it.each(UNKNOWN_OUTCOMES)('is sent once more when the request %s and the order still works', async (answer) => {
      const algoId = await workingStop();
      exchange.nextCancels({ answer });

      expect(await settle(cancelFuturesAlgoOrder(exchange.client, algoId))).toEqual({ result: undefined });

      expect(exchange.workingAlgoIds()).toEqual([]);
      expect(exchange.cancelsSent()).toBe(2);
    });

    it('fails with the first error and is not sent again when the network stays down', async () => {
      const algoId = await workingStop();
      exchange.nextCancels({ answer: 'LOSES_THE_CONNECTION' });
      keepTheNetworkDown(LONGER_THAN_THE_WAIT_MS);

      const { error } = await settle(cancelFuturesAlgoOrder(exchange.client, algoId));

      expect(error).toMatchObject({ message: 'socket hang up' });
      expect(exchange.cancelsSent()).toBe(1);
      expect(exchange.workingAlgoIds()).toEqual([algoId]);
    });

    it('fails when the order still works after the second request', async () => {
      const algoId = await workingStop();
      exchange.nextCancels({ answer: 'NEVER_ANSWERS' }, { answer: 'NEVER_ANSWERS' });

      const { error } = await settle(cancelFuturesAlgoOrder(exchange.client, algoId));

      expect(error).toBeInstanceOf(Error);
      expect(exchange.workingAlgoIds()).toEqual([algoId]);
    });
  });
});
