import type { BackendExecution } from '../useOrderLinesRenderer';
import { parseCloseTarget } from './closeOrderTargetParser';

const PRICE_TOLERANCE_WITHOUT_TICK = 0.001;

export interface UnconfirmedEntry extends BackendExecution {
  rowIdsBefore: ReadonlySet<string>;
  orderId?: string;
}

export interface EntryAnswer {
  orderId: string | number;
  status: string;
}

export type LiveRow = Pick<BackendExecution, 'id' | 'symbol' | 'side' | 'status' | 'entryPrice'> & { entryOrderId?: string | null };

const orderIdOf = ({ id, entryOrderId }: LiveRow): string | undefined => {
  const target = parseCloseTarget(id);
  return target.kind === 'exchange' ? target.exchangeOrderId : entryOrderId ?? undefined;
};

const isRowOf = (entry: UnconfirmedEntry, row: LiveRow, tickSize: number): boolean => {
  if (row.symbol !== entry.symbol || row.side !== entry.side || entry.rowIdsBefore.has(row.id)) return false;
  const orderId = orderIdOf(row);
  if (entry.orderId && orderId) return orderId === entry.orderId;
  const price = Number(entry.entryPrice);
  const tolerance = tickSize || price * PRICE_TOLERANCE_WITHOUT_TICK;
  return row.status === 'pending' && Math.abs(Number(row.entryPrice) - price) < tolerance;
};

export const withoutConfirmed = (entries: UnconfirmedEntry[], rows: LiveRow[], tickSize: number): UnconfirmedEntry[] => {
  const rowIdByEntryId = new Map<string, string>();
  const answeredFirst = [...entries].sort((a, b) => Number(!a.orderId) - Number(!b.orderId));
  for (const entry of answeredFirst) {
    const takenRowIds = [...rowIdByEntryId.values()];
    const row = rows.find((candidate) => !takenRowIds.includes(candidate.id) && isRowOf(entry, candidate, tickSize));
    if (row) rowIdByEntryId.set(entry.id, row.id);
  }
  if (rowIdByEntryId.size === 0) return entries;
  return entries
    .filter(({ id }) => !rowIdByEntryId.has(id))
    .map((entry) => ({ ...entry, rowIdsBefore: new Set([...entry.rowIdsBefore, ...rowIdByEntryId.values()]) }));
};

export const afterAnswer = (entries: UnconfirmedEntry[], entryId: string, answer: EntryAnswer): UnconfirmedEntry[] => {
  if (answer.status !== 'NEW') return entries.filter(({ id }) => id !== entryId);
  return entries.map((entry) => (entry.id === entryId ? { ...entry, orderId: String(answer.orderId), openedAt: new Date() } : entry));
};
