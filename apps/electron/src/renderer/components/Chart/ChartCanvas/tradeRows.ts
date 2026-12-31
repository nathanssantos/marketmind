import type { FibonacciProjectionData, MarketType } from '@marketmind/types';
import type { OptimisticOverride } from '@renderer/context/OptimisticOrderOverridesContext';
import type { OrphanOrderEntry } from '@renderer/hooks/orphanOrdersClassifier';
import type { trpc } from '@renderer/utils/trpc';
import type { BackendExecution } from '../orderLineTypes';
import { parseCloseTarget } from './closeOrderTargetParser';

type ActiveExecutionsCache = ReturnType<typeof trpc.useUtils>['autoTrading']['getActiveExecutions'];

export type ActiveExecutionRow = NonNullable<ReturnType<ActiveExecutionsCache['getData']>>[number];

type OverriddenField = keyof OptimisticOverride['patches'];
type OverridableRow = Pick<BackendExecution, 'id' | OverriddenField>;

const OVERRIDDEN_FIELDS: OverriddenField[] = ['stopLoss', 'takeProfit', 'entryPrice', 'status'];

export const executionOfRow = (row: ActiveExecutionRow): BackendExecution => ({
  id: row.id,
  symbol: row.symbol,
  side: row.side,
  entryPrice: row.entryPrice,
  quantity: row.quantity,
  stopLoss: row.stopLoss,
  takeProfit: row.takeProfit,
  status: row.status,
  setupType: row.setupType,
  profileId: row.profileId,
  marketType: row.marketType,
  openedAt: row.openedAt,
  triggerKlineOpenTime: row.triggerKlineOpenTime,
  fibonacciProjection: row.fibonacciProjection ? JSON.parse(row.fibonacciProjection) as FibonacciProjectionData : null,
  leverage: row.leverage ?? 1,
  liquidationPrice: row.liquidationPrice,
  breakevenPrice: row.breakevenPrice,
  entryFee: row.entryFee,
  commissionAsset: row.commissionAsset,
  accumulatedFunding: row.accumulatedFunding,
});

export const executionOfRestingOrder = (order: OrphanOrderEntry, marketType: MarketType): BackendExecution => ({
  id: order.id,
  symbol: order.symbol,
  side: order.side === 'BUY' ? 'LONG' : 'SHORT',
  entryPrice: order.price,
  quantity: order.quantity,
  stopLoss: null,
  takeProfit: null,
  status: 'pending',
  setupType: null,
  marketType,
  openedAt: order.createdAt,
  entryOrderType: order.type as BackendExecution['entryOrderType'],
});

export const withOverride = (row: BackendExecution, override: OptimisticOverride | undefined): BackendExecution => {
  if (!override) return row;
  const { entryPrice, ...patches } = override.patches;
  return { ...row, ...patches, ...(entryPrice && row.status === 'pending' && { entryPrice }) };
};

export const isHiddenByOverride = (override: OptimisticOverride | undefined): boolean =>
  override?.patches.status === 'cancelled' || override?.patches.status === 'closed';

const isPatchConfirmed = (patched: string | null | undefined, stored: string | null): boolean => {
  if (patched === null || patched === undefined) return stored === null;
  return stored === patched || Number(stored) === Number(patched);
};

export const isOverrideSettled = (id: string, { patches }: OptimisticOverride, rows: OverridableRow[]): boolean => {
  const row = rows.find((candidate) => candidate.id === id);
  if (!row) return parseCloseTarget(id).kind !== 'exchange';
  return OVERRIDDEN_FIELDS.every((field) => !(field in patches) || isPatchConfirmed(patches[field], row[field]));
};
