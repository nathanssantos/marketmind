import type { DepthLevel } from '@marketmind/types';
import { useLiveStream } from './useLiveStream';
import { useSymbolStreamSubscription } from './socket';

export const useDepth = (symbol: string | null, enabled = true): { bids: DepthLevel[]; asks: DepthLevel[] } => {
  useSymbolStreamSubscription('depth', enabled && symbol ? symbol : undefined);

  const data = useLiveStream('depth:update', {
    enabled: enabled && !!symbol,
  });

  const matches = data && (!symbol || data.symbol === symbol) ? data : null;

  return {
    bids: matches?.bids ?? [],
    asks: matches?.asks ?? [],
  };
};
