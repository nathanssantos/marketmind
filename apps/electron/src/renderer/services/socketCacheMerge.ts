interface ExecutionLike {
  id: string;
  status?: string | null;
  entryOrderId?: string | number | null;
  [key: string]: unknown;
}

interface OrderLike {
  id?: string;
  orderId?: string;
  status?: string;
  [key: string]: unknown;
}

const hasChange = <T extends Record<string, unknown>>(
  existing: T,
  patch: Partial<T>,
): boolean => {
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (existing[key] !== patch[key]) return true;
  }
  return false;
};

const patchRow = <T>(
  rows: T[],
  isTarget: (row: T) => boolean,
  patch: (row: T) => T,
): T[] => {
  const index = rows.findIndex(isTarget);
  const row = rows[index];
  if (row === undefined) return rows;
  const patched = patch(row);
  return patched === row ? rows : rows.map((candidate, i) => (i === index ? patched : candidate));
};

const applyChanges = <T extends Record<string, unknown>>(existing: T, patch: Partial<T>): T =>
  hasChange(existing, patch) ? { ...existing, ...patch } : existing;

export const mergePositionUpdate = <T extends ExecutionLike>(
  prev: T[] | undefined,
  payload: Partial<T> & { id?: string },
): T[] => {
  if (!prev) return [];
  if (!payload.id) return prev;
  return patchRow(prev, (e) => e.id === payload.id, (existing) => applyChanges(existing, payload));
};

export const mergePositionClosed = <T extends ExecutionLike>(
  prev: T[] | undefined,
  payload: { positionId: string; pnl?: number; pnlPercent?: number; exitReason?: string; exitPrice?: number },
): T[] => {
  if (!prev) return [];
  return patchRow(prev, (e) => e.id === payload.positionId, (existing) => {
    if (existing.status === 'closed') return existing;
    return {
      ...existing,
      status: 'closed',
      ...(payload.pnl !== undefined ? { pnl: String(payload.pnl) } : {}),
      ...(payload.pnlPercent !== undefined ? { pnlPercent: String(payload.pnlPercent) } : {}),
      ...(payload.exitReason !== undefined ? { exitReason: payload.exitReason } : {}),
      ...(payload.exitPrice !== undefined ? { exitPrice: String(payload.exitPrice) } : {}),
    };
  });
};

export const mergeOrderCreated = <T extends OrderLike>(
  prev: T[] | undefined,
  payload: T,
): T[] => {
  if (!prev) return [payload];
  const key = payload.orderId ?? payload.id;
  if (!key) return prev;
  const exists = prev.some((o) => (o.orderId ?? o.id) === key);
  if (exists) return prev;
  return [payload, ...prev];
};

export const mergeOrderUpdate = <T extends OrderLike>(
  prev: T[] | undefined,
  payload: Partial<T> & { orderId?: string; id?: string },
): T[] => {
  if (!prev) return [];
  const key = payload.orderId ?? payload.id;
  if (!key) return prev;
  return patchRow(prev, (o) => (o.orderId ?? o.id) === key, (existing) => applyChanges(existing, payload));
};

export const mergeOrderCancelled = <T extends OrderLike>(
  prev: T[] | undefined,
  orderId: string,
): T[] => {
  if (!prev) return [];
  const idx = prev.findIndex((o) => (o.orderId ?? o.id) === orderId);
  if (idx < 0) return prev;
  return prev.filter((_, index) => index !== idx);
};

interface WalletLike {
  id: string;
  currentBalance?: string | null;
  totalWalletBalance?: string | null;
  [key: string]: unknown;
}

interface WalletUpdatePayload {
  reason?: string;
  balances?: { a: string; wb: string; cw?: string; bc?: string }[];
  currentBalance?: string;
  totalWalletBalance?: string;
  walletId?: string;
}

export const mergeWalletBalanceUpdate = <T extends WalletLike>(
  prev: T[] | undefined,
  walletId: string,
  payload: WalletUpdatePayload,
): T[] | undefined => {
  if (!prev) return prev;
  const usdt = payload.balances?.find((b) => b.a === 'USDT');
  const candidates = [usdt?.wb, usdt?.cw, payload.currentBalance, payload.totalWalletBalance];
  const newBalance = candidates.find((v): v is string => Boolean(v));
  if (!newBalance) return prev;
  const isReportedByTheStream = [usdt?.wb, usdt?.cw].some(Boolean);
  const newTotal = isReportedByTheStream || !payload.totalWalletBalance ? newBalance : payload.totalWalletBalance;
  return patchRow(prev, (wallet) => wallet.id === walletId, (wallet) => {
    if (wallet.currentBalance === newBalance && wallet.totalWalletBalance === newTotal) return wallet;
    return { ...wallet, currentBalance: newBalance, totalWalletBalance: newTotal };
  });
};
