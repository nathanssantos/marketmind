import type { MarketType } from '@marketmind/types';
import { logger } from '../../logging/logger';

const LONGEST_WAIT_FOR_AN_ENTRY_MS = 30_000;
const UNKNOWN_SUBMIT_SETTLES_AFTER_MS = 60_000;

export interface AutomaticEntryTarget {
  walletId: string;
  symbol: string;
}

interface Signal {
  given: Promise<void>;
  give: () => void;
}

type OrderSide = 'BUY' | 'SELL';

interface EntryInProgress {
  side: OrderSide | null;
  orderId: string | null;
  sent: Signal;
  finished: Signal;
}

const entriesInProgress = new Map<string, EntryInProgress>();
const closedUntil = new Map<string, number>();

const keyOf = ({ walletId, symbol }: AutomaticEntryTarget): string => `${walletId}:${symbol}`;

const createSignal = (): Signal => {
  let give = (): void => undefined;
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });
  return { given, give };
};

const isClosed = (key: string): boolean => {
  if (Date.now() < (closedUntil.get(key) ?? 0)) return true;
  closedUntil.delete(key);
  return false;
};

export const claimAutomaticEntry = (target: AutomaticEntryTarget): (() => void) | null => {
  const key = keyOf(target);
  if (entriesInProgress.has(key) || isClosed(key)) return null;

  const entry: EntryInProgress = { side: null, orderId: null, sent: createSignal(), finished: createSignal() };
  entriesInProgress.set(key, entry);

  return () => {
    if (entriesInProgress.get(key) === entry) entriesInProgress.delete(key);
    entry.sent.give();
    entry.finished.give();
  };
};

export const startSendingAutomaticEntry = (target: AutomaticEntryTarget, side: OrderSide): void => {
  const entry = entriesInProgress.get(keyOf(target));
  if (entry) entry.side = side;
};

export const finishSendingAutomaticEntry = (target: AutomaticEntryTarget, orderId: string | null): void => {
  const entry = entriesInProgress.get(keyOf(target));
  if (!entry) return;
  entry.orderId = orderId;
  entry.sent.give();
};

export const isAutomaticEntryInProgress = (target: AutomaticEntryTarget): boolean => entriesInProgress.has(keyOf(target));

interface AutomaticEntryInProgress {
  symbol: string;
  finished: Promise<void>;
}

export const automaticEntriesInProgress = (walletId: string): AutomaticEntryInProgress[] => {
  const walletPrefix = keyOf({ walletId, symbol: '' });
  return [...entriesInProgress]
    .filter(([key]) => key.startsWith(walletPrefix))
    .map(([key, { finished }]) => ({ symbol: key.slice(walletPrefix.length), finished: finished.given }));
};

const finishedStoring = async (entry: EntryInProgress, orderId: string): Promise<void> => {
  await entry.sent.given;
  if (entry.orderId === orderId) await entry.finished.given;
};

interface OrderReport extends AutomaticEntryTarget {
  orderId: string;
  side: OrderSide;
}

export const automaticEntryOfOrderStored = async ({ walletId, symbol, orderId, side }: OrderReport): Promise<void> => {
  const entry = entriesInProgress.get(keyOf({ walletId, symbol }));
  if (entry?.side !== side) return;

  let limit: NodeJS.Timeout | undefined;
  const ranOut = new Promise<true>((resolve) => {
    limit = setTimeout(() => resolve(true), LONGEST_WAIT_FOR_AN_ENTRY_MS);
  });
  const waitedTooLong = await Promise.race([finishedStoring(entry, orderId).then(() => false), ranOut]);
  clearTimeout(limit);

  if (waitedTooLong) logger.warn({ walletId, symbol, orderId }, '[AutomaticEntry] Entry not finished in time, its order report goes on');
};

export const closeAfterUnsavedEntry = (target: AutomaticEntryTarget, marketType: MarketType): void => {
  if (marketType === 'SPOT') closedUntil.set(keyOf(target), Infinity);
};

export const closeAfterUnknownSubmit = (target: AutomaticEntryTarget, marketType: MarketType): void => {
  closedUntil.set(keyOf(target), marketType === 'SPOT' ? Infinity : Date.now() + UNKNOWN_SUBMIT_SETTLES_AFTER_MS);
};

export const forgetAutomaticEntries = (): void => {
  entriesInProgress.clear();
  closedUntil.clear();
};
