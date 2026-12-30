import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  markExecutionClosedInAllCaches,
  patchExecutionInAllCaches,
  replaceOpenExecutionsInAllCaches,
} from './executionCacheSync';

// Hard-coded mirrors of the keys `getQueryKey(trpc.x.y)` produces.
// The trpc proxy paths aren't materialized at vitest module-load
// (no React provider), so we build keys manually here. Helper code
// uses `getQueryKey` which produces the same shape — kept in sync
// by the integration test in RealtimeTradingSyncContext.
const tradeExecKey = [['trading', 'getTradeExecutions']];
const activeExecKey = [['autoTrading', 'getActiveExecutions']];

interface Execution {
  id: string;
  walletId: string;
  status?: string | null;
  stopLoss?: string | null;
  pnl?: string | null;
}

/**
 * Builds the tRPC v11 cache key for a given procedure + input. Mirrors
 * what `useQuery` writes when it caches a response, so the test can
 * pre-seed the cache and verify the helper's predicate matches.
 *
 * The {input, type} wrapper is what tRPC's react-query bridge stores
 * at queryKey[1]; the helper reads `wrapper.input` — keep these in
 * sync if tRPC ever changes the shape.
 */
const buildKey = (procedureKey: readonly unknown[], input: object) => [
  ...procedureKey,
  { input, type: 'query' },
];

const seedAllVariants = (qc: QueryClient, walletId: string, rows: Execution[]) => {
  qc.setQueryData(buildKey(tradeExecKey, { walletId, status: 'open', limit: 500 }), rows);
  qc.setQueryData(buildKey(tradeExecKey, { walletId, limit: 100 }), rows);
  qc.setQueryData(buildKey(tradeExecKey, { walletId, status: 'closed', limit: 100 }), [
    { id: 'closed-1', walletId, status: 'closed' },
  ]);
  qc.setQueryData(buildKey(activeExecKey, { walletId }), rows);
};

const readVariants = (qc: QueryClient, walletId: string) => ({
  tradeOpen500: qc.getQueryData<Execution[]>(buildKey(tradeExecKey, { walletId, status: 'open', limit: 500 })),
  tradeAll100: qc.getQueryData<Execution[]>(buildKey(tradeExecKey, { walletId, limit: 100 })),
  tradeClosed100: qc.getQueryData<Execution[]>(buildKey(tradeExecKey, { walletId, status: 'closed', limit: 100 })),
  activeWallet: qc.getQueryData<Execution[]>(buildKey(activeExecKey, { walletId })),
});

describe('executionCacheSync', () => {
  describe('replaceOpenExecutionsInAllCaches', () => {
    it('reads again only the lists that were being read, and only of that wallet', async () => {
      const qc = new QueryClient();
      const reads: string[] = [];
      const answers: Array<() => void> = [];
      const readList = (name: string, queryKey: unknown[]) =>
        qc.fetchQuery({
          queryKey,
          queryFn: () => {
            reads.push(name);
            return new Promise<Execution[]>((resolve) => { answers.push(() => resolve([])); });
          },
        });
      seedAllVariants(qc, 'w1', [{ id: 'e1', walletId: 'w1', status: 'open' }]);
      seedAllVariants(qc, 'w2', [{ id: 'e2', walletId: 'w2', status: 'open' }]);
      const lists = [
        readList('w1 being read', buildKey(activeExecKey, { walletId: 'w1' })),
        readList('w2 being read', buildKey(activeExecKey, { walletId: 'w2' })),
      ];

      replaceOpenExecutionsInAllCaches(qc, 'w1', [{ id: 'e1', walletId: 'w1', status: 'open', stopLoss: '50000' }]);

      expect(reads).toEqual(['w1 being read', 'w2 being read', 'w1 being read']);
      answers.forEach((answer) => answer());
      await Promise.all(lists);
    });

    it('replaces open-rows variants for the target wallet on both procedures', () => {
      const qc = new QueryClient();
      const seed: Execution[] = [{ id: 'e1', walletId: 'w1', status: 'open', stopLoss: '49000' }];
      seedAllVariants(qc, 'w1', seed);

      const next: Execution[] = [
        { id: 'e1', walletId: 'w1', status: 'open', stopLoss: '50000' },
        { id: 'e2', walletId: 'w1', status: 'open', stopLoss: '60000' },
      ];
      replaceOpenExecutionsInAllCaches(qc, 'w1', next);

      const after = readVariants(qc, 'w1');
      expect(after.tradeOpen500).toEqual(next);
      expect(after.tradeAll100).toEqual(next);
      expect(after.activeWallet).toEqual(next);
    });

    it('does NOT pollute status:"closed" variants', () => {
      const qc = new QueryClient();
      seedAllVariants(qc, 'w1', [{ id: 'e1', walletId: 'w1', status: 'open' }]);

      const closedBefore = readVariants(qc, 'w1').tradeClosed100;
      replaceOpenExecutionsInAllCaches(qc, 'w1', [{ id: 'e9', walletId: 'w1', status: 'open' }]);
      const closedAfter = readVariants(qc, 'w1').tradeClosed100;

      // Closed-only variant must remain identical.
      expect(closedAfter).toBe(closedBefore);
    });

    it('does NOT touch other wallets', () => {
      const qc = new QueryClient();
      seedAllVariants(qc, 'w1', [{ id: 'e1', walletId: 'w1', status: 'open' }]);
      const w2Seed: Execution[] = [{ id: 'x', walletId: 'w2', status: 'open' }];
      qc.setQueryData(buildKey(activeExecKey, { walletId: 'w2' }), w2Seed);

      replaceOpenExecutionsInAllCaches(qc, 'w1', [{ id: 'e9', walletId: 'w1', status: 'open' }]);

      expect(qc.getQueryData(buildKey(activeExecKey, { walletId: 'w2' }))).toBe(w2Seed);
    });

    it('keeps the resting entries where the list holds them, and nowhere else', () => {
      const qc = new QueryClient();
      const resting: Execution = { id: 'p1', walletId: 'w1', status: 'pending' };
      const filled: Execution = { id: 'p2', walletId: 'w1', status: 'pending' };
      const closed: Execution = { id: 'gone', walletId: 'w1', status: 'open' };
      seedAllVariants(qc, 'w1', [resting, filled, closed]);

      const open: Execution[] = [{ id: 'p2', walletId: 'w1', status: 'open' }];
      replaceOpenExecutionsInAllCaches(qc, 'w1', open);

      const after = readVariants(qc, 'w1');
      expect(after.activeWallet).toEqual([...open, resting]);
      expect(after.tradeAll100).toEqual([...open, resting]);
      expect(after.tradeOpen500).toEqual(open);
    });

    it('drops the resting entry the caller has just cancelled', () => {
      const qc = new QueryClient();
      const resting: Execution = { id: 'p1', walletId: 'w1', status: 'pending' };
      seedAllVariants(qc, 'w1', [resting, { id: 'p2', walletId: 'w1', status: 'pending' }]);

      replaceOpenExecutionsInAllCaches(qc, 'w1', [], { isCancelledEntry: ({ id }) => id === 'p2' });

      expect(readVariants(qc, 'w1').activeWallet).toEqual([resting]);
    });

    it('leaves a list that was never read unread, instead of showing it without its resting entries', () => {
      const qc = new QueryClient();
      const key = buildKey(activeExecKey, { walletId: 'w1' });
      qc.getQueryCache().build(qc, { queryKey: key });

      replaceOpenExecutionsInAllCaches(qc, 'w1', [{ id: 'e1', walletId: 'w1', status: 'open' }]);

      expect(qc.getQueryData(key)).toBeUndefined();
    });

    it('no-ops on empty walletId', () => {
      const qc = new QueryClient();
      seedAllVariants(qc, 'w1', [{ id: 'e1', walletId: 'w1', status: 'open' }]);
      const before = readVariants(qc, 'w1');
      replaceOpenExecutionsInAllCaches(qc, '', []);
      expect(readVariants(qc, 'w1').tradeOpen500).toBe(before.tradeOpen500);
    });
  });

  describe('patchExecutionInAllCaches', () => {
    it('patches the target row across every wallet-scoped variant', () => {
      const qc = new QueryClient();
      const seed: Execution[] = [
        { id: 'e1', walletId: 'w1', status: 'open', stopLoss: '49000' },
        { id: 'e2', walletId: 'w1', status: 'open', stopLoss: '60000' },
      ];
      seedAllVariants(qc, 'w1', seed);

      patchExecutionInAllCaches(qc, 'w1', { id: 'e1', stopLoss: '50500' });

      const after = readVariants(qc, 'w1');
      const findE1 = (rows?: Execution[]) => rows?.find((r) => r.id === 'e1');
      expect(findE1(after.tradeOpen500)?.stopLoss).toBe('50500');
      expect(findE1(after.tradeAll100)?.stopLoss).toBe('50500');
      expect(findE1(after.activeWallet)?.stopLoss).toBe('50500');
      // e2 untouched
      expect(after.tradeOpen500?.find((r) => r.id === 'e2')?.stopLoss).toBe('60000');
    });

    it('returns the same array reference when nothing matched (cheap re-render)', () => {
      const qc = new QueryClient();
      const seed: Execution[] = [{ id: 'e1', walletId: 'w1', status: 'open' }];
      seedAllVariants(qc, 'w1', seed);

      patchExecutionInAllCaches(qc, 'w1', { id: 'never-existed', stopLoss: '0' });

      // mergePositionUpdate returns same ref when id not found, so the
      // cache value's identity should be preserved (downstream React.memo
      // short-circuits cheaply).
      const after = readVariants(qc, 'w1');
      expect(after.tradeOpen500).toBe(seed);
      expect(after.activeWallet).toBe(seed);
    });
  });

  describe('patchExecutionInAllCaches with a row the lists do not have', () => {
    const fullRow = (over: Partial<Execution> & Record<string, unknown> = {}) => ({
      id: 'new', walletId: 'w1', symbol: 'BTCUSDT', side: 'LONG', status: 'pending', entryPrice: '100', quantity: '1', stopLoss: null, takeProfit: null,
      marketType: 'FUTURES', openedAt: '2026-01-01T00:00:00.000Z', entryOrderId: '1', stopLossOrderId: null, stopLossAlgoId: null,
      takeProfitOrderId: null, takeProfitAlgoId: null, trailingStopAlgoId: null, ...over,
    });
    const known: Execution = { id: 'e1', walletId: 'w1', status: 'open' };
    const idsOf = (rows?: Execution[]) => rows?.map(({ id }) => id);

    it.each([
      { status: 'pending', inTheOpenList: ['e1'] },
      { status: 'open', inTheOpenList: ['new', 'e1'] },
    ])('adds a whole $status row to every list it belongs to, and to no other', ({ status, inTheOpenList }) => {
      const qc = new QueryClient();
      seedAllVariants(qc, 'w1', [known]);
      seedAllVariants(qc, 'w2', [{ id: 'x', walletId: 'w2', status: 'open' }]);

      patchExecutionInAllCaches(qc, 'w1', fullRow({ status }));

      const after = readVariants(qc, 'w1');
      expect(idsOf(after.activeWallet)).toEqual(['new', 'e1']);
      expect(idsOf(after.tradeAll100)).toEqual(['new', 'e1']);
      expect(idsOf(after.tradeOpen500)).toEqual(inTheOpenList);
      expect(idsOf(after.tradeClosed100)).toEqual(['closed-1']);
      expect(idsOf(readVariants(qc, 'w2').activeWallet)).toEqual(['x']);
    });

    it.each([
      { why: 'has another symbol', filter: { symbol: 'ETHUSDT' } },
      { why: 'searches for another symbol', filter: { search: 'eth' } },
      { why: 'is a later page', filter: { offset: 25 } },
    ])('leaves alone a list that $why', ({ filter }) => {
      const qc = new QueryClient();
      const key = buildKey(tradeExecKey, { walletId: 'w1', limit: 25, ...filter });
      qc.setQueryData(key, [known]);

      patchExecutionInAllCaches(qc, 'w1', fullRow());

      expect(idsOf(qc.getQueryData<Execution[]>(key))).toEqual(['e1']);
    });

    it.each([
      { why: 'of a cancelled trade', row: fullRow({ status: 'cancelled' }) },
      { why: 'of another wallet', row: fullRow({ walletId: 'w2' }) },
      { why: 'with only some columns', row: { id: 'new', walletId: 'w1', symbol: 'BTCUSDT', status: 'open', stopLoss: '90' } },
    ])('ignores a row $why', ({ row }) => {
      const qc = new QueryClient();
      seedAllVariants(qc, 'w1', [known]);

      patchExecutionInAllCaches(qc, 'w1', row);

      expect(idsOf(readVariants(qc, 'w1').activeWallet)).toEqual(['e1']);
    });

    it('does not make a list that was never read look read', () => {
      const qc = new QueryClient();
      const key = buildKey(activeExecKey, { walletId: 'w1' });
      qc.getQueryCache().build(qc, { queryKey: key });

      patchExecutionInAllCaches(qc, 'w1', fullRow());

      expect(qc.getQueryData(key)).toBeUndefined();
    });
  });

  describe('markExecutionClosedInAllCaches', () => {
    it('flips status + merges pnl across every wallet-scoped variant', () => {
      const qc = new QueryClient();
      const seed: Execution[] = [{ id: 'e1', walletId: 'w1', status: 'open', stopLoss: '49000' }];
      seedAllVariants(qc, 'w1', seed);

      markExecutionClosedInAllCaches(qc, 'w1', { positionId: 'e1', pnl: 12.5, pnlPercent: 1.2, exitReason: 'STOP_LOSS' });

      const after = readVariants(qc, 'w1');
      const findE1 = (rows?: Execution[]) => rows?.find((r) => r.id === 'e1') as Execution & { pnl?: string; exitReason?: string };
      expect(findE1(after.tradeOpen500)?.status).toBe('closed');
      expect(findE1(after.tradeOpen500)?.pnl).toBe('12.5');
      expect(findE1(after.tradeAll100)?.status).toBe('closed');
      expect(findE1(after.activeWallet)?.status).toBe('closed');
    });
  });
});
