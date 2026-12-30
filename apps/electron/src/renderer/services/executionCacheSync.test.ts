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
      const listsRead: Array<Promise<Execution[]>> = [];
      const readList = (name: string, queryKey: unknown[]) => {
        listsRead.push(qc.fetchQuery({
          queryKey,
          queryFn: () => {
            reads.push(name);
            return new Promise<Execution[]>((resolve) => { answers.push(() => resolve([])); });
          },
        }));
      };
      seedAllVariants(qc, 'w1', [{ id: 'e1', walletId: 'w1', status: 'open' }]);
      seedAllVariants(qc, 'w2', [{ id: 'e2', walletId: 'w2', status: 'open' }]);
      readList('w1 being read', buildKey(activeExecKey, { walletId: 'w1' }));
      readList('w2 being read', buildKey(activeExecKey, { walletId: 'w2' }));

      replaceOpenExecutionsInAllCaches(qc, 'w1', [{ id: 'e1', walletId: 'w1', status: 'open', stopLoss: '50000' }]);

      expect(reads).toEqual(['w1 being read', 'w2 being read', 'w1 being read']);
      answers.forEach((answer) => answer());
      await Promise.allSettled(listsRead);
      qc.clear();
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
