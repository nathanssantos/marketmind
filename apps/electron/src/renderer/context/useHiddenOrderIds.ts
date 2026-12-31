import { useQueryClient, type Query } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { findOpenOrderLists, listsOrder } from '../services/openOrderLists';

const LONGEST_HIDDEN_MS = 30_000;

interface HiddenOrder {
  readsThatBeganBefore: Map<string, Query['promise']>;
  listsWithoutIt: Set<string>;
  timer: ReturnType<typeof setTimeout>;
}

export interface HiddenOrderIds {
  hiddenOrderIdsRef: RefObject<Set<string>>;
  hiddenVersion: number;
  hideOrder: (orderId: string) => void;
  showOrder: (orderId: string) => void;
}

export const useHiddenOrderIds = (): HiddenOrderIds => {
  const queryClient = useQueryClient();
  const hiddenOrdersRef = useRef(new Map<string, HiddenOrder>());
  const hiddenOrderIdsRef = useRef(new Set<string>());
  const [hiddenVersion, setHiddenVersion] = useState(0);

  const showOrder = useCallback((orderId: string): void => {
    const hidden = hiddenOrdersRef.current.get(orderId);
    if (!hidden) return;
    clearTimeout(hidden.timer);
    hiddenOrdersRef.current.delete(orderId);
    hiddenOrderIdsRef.current.delete(orderId);
    setHiddenVersion((version) => version + 1);
  }, []);

  const hideOrder = useCallback((orderId: string): void => {
    clearTimeout(hiddenOrdersRef.current.get(orderId)?.timer);
    hiddenOrdersRef.current.set(orderId, {
      readsThatBeganBefore: new Map(findOpenOrderLists(queryClient).map((list) => [list.queryHash, list.promise])),
      listsWithoutIt: new Set(),
      timer: setTimeout(() => showOrder(orderId), LONGEST_HIDDEN_MS),
    });
    hiddenOrderIdsRef.current.add(orderId);
    setHiddenVersion((version) => version + 1);
  }, [queryClient, showOrder]);

  useEffect(() => queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || event.action.manual) return;
    if (hiddenOrdersRef.current.size === 0) return;
    const lists = findOpenOrderLists(queryClient);
    const listRead = lists.find((list) => list === event.query);
    if (!listRead) return;

    for (const [orderId, { readsThatBeganBefore, listsWithoutIt }] of hiddenOrdersRef.current) {
      const readBefore = readsThatBeganBefore.get(listRead.queryHash);
      if (readBefore && readBefore === listRead.promise) continue;
      if (listsOrder(listRead, orderId)) listsWithoutIt.delete(listRead.queryHash);
      else listsWithoutIt.add(listRead.queryHash);

      const isGone = lists.every((list) =>
        !listsOrder(list, orderId) && (!list.isActive() || listsWithoutIt.has(list.queryHash)));
      if (isGone) showOrder(orderId);
    }
  }), [queryClient, showOrder]);

  useEffect(() => {
    const hiddenOrders = hiddenOrdersRef.current;
    return () => hiddenOrders.forEach(({ timer }) => clearTimeout(timer));
  }, []);

  return { hiddenOrderIdsRef, hiddenVersion, hideOrder, showOrder };
};
