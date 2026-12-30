import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => ({ emitDepthUpdate: vi.fn() }),
}));
vi.mock('../../services/binance-client', () => ({
  silentWsLogger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, trace: () => {}, silly: () => {} },
}));
vi.mock('binance', () => {
  class FakeWebsocketClient {
    private handlers = new Map<string, ((data: unknown) => void)[]>();
    on(event: string, handler: (data: unknown) => void): void {
      const list = this.handlers.get(event) ?? [];
      list.push(handler);
      this.handlers.set(event, list);
    }
    closeAll(): void {}
    subscribeDiffBookDepth(_s: string, _n: number, _m: string): Promise<void> { return Promise.resolve(); }
    emitMessage(data: unknown): void {
      for (const h of this.handlers.get('message') ?? []) h(data);
    }
  }
  return { WebsocketClient: FakeWebsocketClient };
});

import { BinanceDepthStreamService } from '../../services/binance-depth-stream';

// Minimal REST client stub for the snapshot path (not exercised here).
const fakeRest = { getOrderBook: vi.fn().mockResolvedValue({ lastUpdateId: 1, bids: [], asks: [] }) };

const client = (s: BinanceDepthStreamService) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (s as any).client as { emitMessage: (d: unknown) => void; subscribeDiffBookDepth: (a: string, b: number, c: string) => Promise<void> };

describe('BinanceDepthStreamService', () => {
  let service: BinanceDepthStreamService;
  beforeEach(() => {
    service = new BinanceDepthStreamService();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    service.start(fakeRest as any);
  });
  afterEach(() => service.stop());

  it('subscribes once per symbol (idempotent, lowercased)', () => {
    const spy = vi.spyOn(client(service), 'subscribeDiffBookDepth');
    service.subscribe('BTCUSDT');
    service.subscribe('btcusdt');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(service.getSubscribedSymbols()).toContain('btcusdt');
  });

  it('does not throw on a non-depth message', () => {
    expect(() => client(service).emitMessage({ e: 'aggTrade', s: 'BTCUSDT' })).not.toThrow();
  });

  it('does not emit for a diff before any snapshot is seeded', () => {
    const observer = vi.fn();
    service.onDepthUpdate(observer);
    client(service).emitMessage({ e: 'depthUpdate', s: 'BTCUSDT', U: 1, u: 5, b: [['100', '1']], a: [['101', '1']] });
    // No snapshot → the diff can't be applied yet → no emit.
    expect(observer).not.toHaveBeenCalled();
  });

  describe('with a book of the exchange', () => {
    const change = (previous: number, id: number, bids: Array<[string, string]>) => ({ e: 'depthUpdate', s: 'BTCUSDT', pu: previous, u: id, b: bids, a: [] });
    const bestBid = () => service.getBook('BTCUSDT')?.bids[0];
    const answerWith = (lastUpdateId: number) => {
      let answer: () => void = () => undefined;
      fakeRest.getOrderBook.mockImplementationOnce(() => new Promise((resolve) => {
        answer = () => resolve({ lastUpdateId, bids: [['100', '2'], ['99', '2']], asks: [['101', '2']] });
      }));
      return () => answer();
    };

    beforeEach(() => {
      fakeRest.getOrderBook.mockClear();
      service.subscribe('BTCUSDT');
    });

    it('is read only after the changes started to arrive, and keeps the ones that came while it was read', async () => {
      const observer = vi.fn();
      service.onDepthUpdate(observer);
      const answer = answerWith(10);
      expect(fakeRest.getOrderBook).not.toHaveBeenCalled();

      client(service).emitMessage(change(8, 9, [['100', '7']]));
      client(service).emitMessage(change(9, 12, [['100', '0']]));
      expect(observer).not.toHaveBeenCalled();
      answer();

      await vi.waitFor(() => expect(bestBid()).toEqual({ price: 99, quantity: 2 }));
      client(service).emitMessage(change(12, 13, [['100', '5']]));
      expect(observer).toHaveBeenCalledTimes(1);
      expect(bestBid()).toEqual({ price: 100, quantity: 5 });
      expect(fakeRest.getOrderBook).toHaveBeenCalledTimes(1);
    });

    it('is not asked for again right after the exchange refused it', async () => {
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      fakeRest.getOrderBook.mockRejectedValueOnce(new Error('Too many requests'));
      client(service).emitMessage(change(8, 9, []));
      await new Promise((resolve) => setImmediate(resolve));

      clock.mockReturnValue(now + 30_000);
      client(service).emitMessage(change(9, 10, []));
      expect(fakeRest.getOrderBook).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(now + 60_000);
      client(service).emitMessage(change(10, 11, []));
      expect(fakeRest.getOrderBook).toHaveBeenCalledTimes(2);
      clock.mockRestore();
    });

    it('is read again when a change is missing', async () => {
      const first = answerWith(10);
      client(service).emitMessage(change(9, 11, []));
      first();
      await vi.waitFor(() => expect(bestBid()).toEqual({ price: 100, quantity: 2 }));
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);

      const second = answerWith(20);
      client(service).emitMessage(change(15, 21, [['100', '0']]));
      second();

      await vi.waitFor(() => expect(bestBid()).toEqual({ price: 99, quantity: 2 }));
      expect(fakeRest.getOrderBook).toHaveBeenCalledTimes(2);
      vi.restoreAllMocks();
    });
  });
});
