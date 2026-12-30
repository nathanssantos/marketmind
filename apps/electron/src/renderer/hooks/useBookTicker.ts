import type { ServerToClientEvents } from '@marketmind/types';
import { useSymbolStreamSubscription } from './socket';
import { useLiveStream } from './useLiveStream';

type BookTicker = Parameters<ServerToClientEvents['bookTicker:update']>[0];

const QUOTE_POLICY = { throttleMs: 250 };

const hasSamePrices = (next: BookTicker, published: BookTicker): boolean =>
  next.symbol === published.symbol && next.bidPrice === published.bidPrice && next.askPrice === published.askPrice;

export const useBookTicker = (symbol: string): { bidPrice: number; askPrice: number } => {
  useSymbolStreamSubscription('bookTicker', symbol || undefined);

  const ticker = useLiveStream('bookTicker:update', {
    enabled: !!symbol,
    policyOverride: QUOTE_POLICY,
    accepts: (payload) => payload.symbol === symbol,
    isSamePayload: hasSamePrices,
  });
  const current = ticker?.symbol === symbol ? ticker : null;

  return { bidPrice: current?.bidPrice ?? 0, askPrice: current?.askPrice ?? 0 };
};
