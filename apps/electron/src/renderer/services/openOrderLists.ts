import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

export interface OpenOrderRow {
  algoId?: string | number;
  orderId?: string | number;
  id?: string;
  symbol?: string;
}

const OPEN_ORDER_LIST_KEYS: QueryKey[] = [
  [['futuresTrading', 'getOpenOrders']],
  [['futuresTrading', 'getOpenAlgoOrders']],
];

export const isRowOf = (orderId: string) => ({ algoId, orderId: exchangeId, id }: OpenOrderRow): boolean =>
  String(algoId ?? exchangeId ?? id) === orderId;

export const findOpenOrderLists = (queryClient: QueryClient): Query[] =>
  OPEN_ORDER_LIST_KEYS.flatMap((queryKey) => queryClient.getQueryCache().findAll({ queryKey }));

export const listsOrder = (list: Query, orderId: string): boolean => {
  const rows = list.state.data as OpenOrderRow[] | undefined;
  return Array.isArray(rows) && rows.some(isRowOf(orderId));
};

export const removeFromOpenOrderLists = (queryClient: QueryClient, orderId: string): void => {
  for (const { queryKey } of findOpenOrderLists(queryClient)) {
    queryClient.setQueryData<OpenOrderRow[]>(queryKey, (rows) => rows?.filter((row) => !isRowOf(orderId)(row)));
  }
};

type OpenOrderList = [queryKey: QueryKey, rows: OpenOrderRow[]];

export interface EmptiedOpenOrders {
  orderIds: Set<string>;
  lists: OpenOrderList[];
}

const orderIdOf = ({ algoId, orderId }: OpenOrderRow): string[] => {
  const id = algoId ?? orderId;
  return id === undefined ? [] : [String(id)];
};

export const emptyOpenOrderLists = (queryClient: QueryClient, symbolOfTheOrders: string): EmptiedOpenOrders => {
  const lists = findOpenOrderLists(queryClient).flatMap<OpenOrderList>(({ queryKey, state }) =>
    (Array.isArray(state.data) ? [[queryKey, state.data as OpenOrderRow[]]] : []));
  const isEmptied = ({ symbol }: OpenOrderRow): boolean => symbol === symbolOfTheOrders;
  for (const [queryKey, rows] of lists) queryClient.setQueryData<OpenOrderRow[]>(queryKey, rows.filter((row) => !isEmptied(row)));
  return { orderIds: new Set(lists.flatMap(([, rows]) => rows.filter(isEmptied).flatMap(orderIdOf))), lists };
};

export const restoreOrdersStillOpen = (
  queryClient: QueryClient,
  lists: OpenOrderList[],
  cancelledIds: ReadonlySet<string>,
): void => {
  const isStillOpen = ({ algoId, orderId }: OpenOrderRow): boolean => !cancelledIds.has(String(algoId ?? orderId));
  for (const [queryKey, rows] of lists) queryClient.setQueryData(queryKey, rows.filter(isStillOpen));
};
