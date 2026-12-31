import type { Order, TradeExecution } from '../../db/schema';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { ENDED_ORDER_STATUSES } from '../trading/ended-order-statuses';

export type ProtectionLevels = Pick<TradeExecution, 'stopLoss' | 'takeProfit'>;

export const FIELDS = ['stopLoss', 'takeProfit'] as const satisfies readonly ProtectionOrderField[];

export const ORDER_ID_COLUMN = { stopLoss: 'stopLossOrderId', takeProfit: 'takeProfitOrderId' } as const;

export const NO_LEG = {
  stopLoss: { stopLoss: null, stopLossOrderId: null },
  takeProfit: { takeProfit: null, takeProfitOrderId: null },
} as const;

export const linkedOrderIdsOf = ({ stopLossOrderId, takeProfitOrderId }: TradeExecution): string[] =>
  [stopLossOrderId, takeProfitOrderId].filter((orderId): orderId is string => orderId !== null);

export const hasLevels = ({ stopLoss, takeProfit }: ProtectionLevels): boolean => stopLoss !== null || takeProfit !== null;

export const mainLegOf = ({ stopLoss }: ProtectionLevels): ProtectionOrderField => (stopLoss === null ? 'takeProfit' : 'stopLoss');

export const isSameLevel = (one: string | null, other: string | null): boolean => (one === null || other === null ? one === other : Number(one) === Number(other));

export const passedLevelOf = ({ stopLoss, takeProfit }: ProtectionLevels, price: number): ProtectionOrderField | null => {
  if (stopLoss !== null && price <= Number(stopLoss)) return 'stopLoss';
  if (takeProfit !== null && price >= Number(takeProfit)) return 'takeProfit';
  return null;
};

export const areSameLevels = (one: ProtectionLevels, other: ProtectionLevels): boolean => FIELDS.every((field) => isSameLevel(one[field], other[field]));

export const isLegInStep = (level: string | null, orderId: string | null, rows: Order[], quantity: string): boolean => {
  if (level === null) return orderId === null;
  const row = rows.find((candidate) => candidate.orderId === orderId);
  return row !== undefined && !ENDED_ORDER_STATUSES.has(row.status) && Number(row.price) === Number(level) && Number(row.origQty) === Number(quantity);
};

export const levelsInForce = ({ stopLossOrderId, takeProfitOrderId }: TradeExecution, rows: Order[]): ProtectionLevels => ({
  stopLoss: rows.find(({ orderId }) => orderId === stopLossOrderId)?.price ?? null,
  takeProfit: rows.find(({ orderId }) => orderId === takeProfitOrderId)?.price ?? null,
});
