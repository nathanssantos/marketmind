import { useMemo } from 'react';
import { QUERY_CONFIGS } from '../../constants/queryPolicies';
import { usePriceSubscription, useSocketEvent } from '../../hooks/socket';
import { usePriceStore } from '../../store/priceStore';
import { trpc } from '../../utils/trpc';

const LISTED_ROWS = 100;
const STATUSES_OF_LIVE_TRADES: ReadonlySet<string | null> = new Set(['open', 'pending']);
const STATUSES_OF_LIVE_ORDERS: ReadonlySet<string> = new Set(['NEW', 'PARTIALLY_FILLED']);

export const useLivePriceFeed = (walletId: string | undefined): void => {
  const input = { walletId: walletId ?? '', limit: LISTED_ROWS };
  const { data: tradeExecutions } = trpc.trading.getTradeExecutions.useQuery(
    input,
    { enabled: !!walletId, staleTime: QUERY_CONFIGS.tradeExecutions.staleTime },
  );
  const { data: orders } = trpc.trading.getOrders.useQuery(
    input,
    { enabled: !!walletId, staleTime: QUERY_CONFIGS.orders.staleTime },
  );

  const liveSymbols = useMemo(() => {
    const trades = (tradeExecutions ?? []).filter(({ status }) => STATUSES_OF_LIVE_TRADES.has(status));
    const resting = (orders ?? []).filter(({ status }) => STATUSES_OF_LIVE_ORDERS.has(status));
    return [...new Set([...trades, ...resting].map(({ symbol }) => symbol))];
  }, [tradeExecutions, orders]);

  usePriceSubscription(liveSymbols);

  useSocketEvent('price:update', ({ symbol, price }) => {
    usePriceStore.getState().updatePrice(symbol, price, 'websocket');
  });
};
