import type { Dispatch, RefObject, SetStateAction } from 'react';
import { useEffect, useState } from 'react';
import { withoutConfirmed, type LiveRow, type UnconfirmedEntry } from './unconfirmedEntries';

const UNCONFIRMED_ENTRY_TTL_MS = 7_000;

interface UseUnconfirmedEntriesExpiryProps {
  entries: UnconfirmedEntry[];
  setEntries: Dispatch<SetStateAction<UnconfirmedEntry[]>>;
  liveRows: LiveRow[];
  tickSize: number;
  orderLoadingMapRef: RefObject<Map<string, number>>;
}

export const useUnconfirmedEntriesExpiry = ({
  entries,
  setEntries,
  liveRows,
  tickSize,
  orderLoadingMapRef,
}: UseUnconfirmedEntriesExpiryProps): void => {
  const [expiryCheck, setExpiryCheck] = useState(0);

  useEffect(() => {
    if (entries.length === 0) return;
    const now = Date.now();
    const isLoading = ({ id }: UnconfirmedEntry): boolean => orderLoadingMapRef.current.has(id);
    const openedAtOf = ({ openedAt }: UnconfirmedEntry): number => new Date(openedAt ?? now).getTime();

    const remaining = withoutConfirmed(entries, liveRows, tickSize)
      .filter((entry) => isLoading(entry) || now - openedAtOf(entry) <= UNCONFIRMED_ENTRY_TTL_MS);
    if (remaining.length !== entries.length) {
      setEntries(remaining);
      return;
    }

    const nextExpiry = Math.min(...remaining.map((entry) => (isLoading(entry) ? now : openedAtOf(entry)) + UNCONFIRMED_ENTRY_TTL_MS));
    const timer = setTimeout(() => setExpiryCheck((check) => check + 1), nextExpiry - now + 1);
    return () => clearTimeout(timer);
  }, [liveRows, tickSize, entries, setEntries, orderLoadingMapRef, expiryCheck]);
};
