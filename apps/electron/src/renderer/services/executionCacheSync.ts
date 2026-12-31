import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';
import type { RouterOutputs } from './trpc';
import {
  mergePositionClosed,
  mergePositionUpdate,
} from './socketCacheMerge';

export type CachedExecution = Partial<RouterOutputs['trading']['getTradeExecutions'][number]> & { id: string };

const queryKeyInput = (query: Query): unknown => {
  const wrapper = query.queryKey[1] as { input?: unknown } | undefined;
  return wrapper?.input;
};

const matchesWallet = (input: unknown, walletId: string): boolean => {
  if (typeof input !== 'object' || input === null) return false;
  return (input as { walletId?: string }).walletId === walletId;
};

const variantWantsOpenRows = (input: unknown): boolean => {
  if (typeof input !== 'object' || input === null) return true;
  const status = (input as { status?: string }).status;
  return status === undefined || status === 'open';
};

const variantWantsPendingRows = (input: unknown): boolean =>
  (input as { status?: string }).status === undefined;

const TRADING_EXECUTIONS_KEY: QueryKey = [['trading', 'getTradeExecutions']];
const ACTIVE_EXECUTIONS_KEY: QueryKey = [['autoTrading', 'getActiveExecutions']];

const executionQueryKeys = (): QueryKey[] => [TRADING_EXECUTIONS_KEY, ACTIVE_EXECUTIONS_KEY];

const restartReadsInFlight = (qc: QueryClient, predicate: (query: Query) => boolean): void => {
  for (const queryKey of executionQueryKeys()) {
    void qc.refetchQueries({ queryKey, fetchStatus: 'fetching', predicate });
  }
};

export const replaceOpenExecutionsInAllCaches = (
  qc: QueryClient,
  walletId: string,
  openExecutions: CachedExecution[],
  { isCancelledEntry = () => false }: { isCancelledEntry?: (row: CachedExecution) => boolean } = {},
): void => {
  if (!walletId) return;
  const openIds = new Set(openExecutions.map(({ id }) => id));
  const stillRests = (row: CachedExecution): boolean =>
    row.status === 'pending' && !openIds.has(row.id) && !isCancelledEntry(row);

  for (const queryKey of executionQueryKeys()) {
    for (const query of qc.getQueryCache().findAll({ queryKey })) {
      const input = queryKeyInput(query);
      if (!matchesWallet(input, walletId) || !variantWantsOpenRows(input)) continue;
      qc.setQueryData<CachedExecution[]>(query.queryKey, (rows) => {
        if (!variantWantsPendingRows(input)) return openExecutions;
        return rows && [...openExecutions, ...rows.filter(stillRests)];
      });
    }
  }
  restartReadsInFlight(qc, (query) => matchesWallet(queryKeyInput(query), walletId));
};

const COLUMNS_THE_LISTS_READ = [
  'symbol', 'side', 'status', 'entryPrice', 'quantity', 'stopLoss', 'takeProfit', 'marketType', 'openedAt',
  'entryOrderId', 'stopLossOrderId', 'stopLossAlgoId', 'takeProfitOrderId', 'takeProfitAlgoId', 'trailingStopAlgoId',
];

const isWholeRow = (patch: Partial<CachedExecution>): patch is CachedExecution =>
  COLUMNS_THE_LISTS_READ.every((column) => column in patch);

const belongsToList = (input: unknown, row: CachedExecution): boolean => {
  const { walletId, status, symbol, search, offset } = input as {
    walletId?: string; status?: string; symbol?: string; search?: string; offset?: number;
  };
  if (row.walletId !== walletId || offset) return false;
  if (row.status !== 'open' && row.status !== 'pending') return false;
  if (status !== undefined && status !== row.status) return false;
  if (symbol && symbol !== row.symbol) return false;
  return !search || String(row.symbol).toLowerCase().includes(search.toLowerCase());
};

export const patchExecutionInAllCaches = (
  qc: QueryClient,
  walletId: string,
  patch: CachedExecution,
): void => {
  if (!walletId) return;
  for (const queryKey of executionQueryKeys()) {
    for (const query of qc.getQueryCache().findAll({ queryKey })) {
      const input = queryKeyInput(query);
      if (!matchesWallet(input, walletId)) continue;
      qc.setQueryData<CachedExecution[]>(query.queryKey, (rows) => {
        const isMissing = rows?.every(({ id }) => id !== patch.id);
        if (rows && isMissing && isWholeRow(patch) && belongsToList(input, patch)) return [patch, ...rows];
        return rows && mergePositionUpdate(rows, patch);
      });
    }
  }
};

const rowsOf = (query: Query): CachedExecution[] | undefined => query.state.data as CachedExecution[] | undefined;

export const patchExecutionFromAnswer = (
  qc: QueryClient,
  patch: CachedExecution,
  { isStillTrueOf = () => true }: { isStillTrueOf?: (row: CachedExecution) => boolean } = {},
): void => {
  const mayHoldTheRow = (query: Query): boolean => rowsOf(query)?.some(({ id }) => id === patch.id) ?? true;

  for (const queryKey of executionQueryKeys()) {
    qc.setQueriesData<CachedExecution[]>(
      { queryKey, predicate: mayHoldTheRow },
      (rows) => (rows?.some((row) => row.id === patch.id && isStillTrueOf(row)) ? mergePositionUpdate(rows, patch) : rows),
    );
  }
  restartReadsInFlight(qc, mayHoldTheRow);
};

export const markExecutionClosedInAllCaches = (
  qc: QueryClient,
  walletId: string,
  payload: { positionId: string; pnl?: number; pnlPercent?: number; exitReason?: string; exitPrice?: number },
): void => {
  if (!walletId) return;
  for (const queryKey of executionQueryKeys()) {
    qc.setQueriesData<CachedExecution[]>(
      {
        queryKey,
        predicate: (query) => matchesWallet(queryKeyInput(query), walletId),
      },
      (prev) => mergePositionClosed(prev, payload),
    );
  }
};

interface OpenExecutionsAnswer {
  walletId?: string | null;
  openExecutions?: CachedExecution[];
}

export const applyOpenExecutionsAnswer = (
  qc: QueryClient,
  { walletId, openExecutions }: OpenExecutionsAnswer,
  options?: { isCancelledEntry?: (row: CachedExecution) => boolean },
): void => {
  if (!openExecutions) return;
  const ownerId = walletId ?? openExecutions[0]?.walletId;
  if (ownerId) replaceOpenExecutionsInAllCaches(qc, ownerId, openExecutions, options);
};

export interface ExecutionOrderIds {
  id: string;
  entryOrderId?: string | null;
  stopLossOrderId?: string | null;
  stopLossAlgoId?: string | null;
  takeProfitOrderId?: string | null;
  takeProfitAlgoId?: string | null;
}

export type ProtectionLeg = 'stopLoss' | 'takeProfit';

const isPresent = (orderId: string | null | undefined): orderId is string => !!orderId;

export const protectionOrderIdsOf = (row: ExecutionOrderIds, leg: ProtectionLeg): string[] =>
  [row[`${leg}OrderId`], row[`${leg}AlgoId`]].filter(isPresent);

export const listCachedActiveExecutions = (qc: QueryClient): ExecutionOrderIds[] =>
  qc.getQueriesData<ExecutionOrderIds[]>({ queryKey: ACTIVE_EXECUTIONS_KEY })
    .flatMap(([, rows]) => (Array.isArray(rows) ? rows : []));
