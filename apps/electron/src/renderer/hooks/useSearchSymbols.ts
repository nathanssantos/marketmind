import type { MarketType } from '@marketmind/types';
import type { QueryHandle } from '../services/trpc';
import { trpc } from '../utils/trpc';

const SHORTEST_SEARCH = 2;

export const useSearchSymbols = (
  query: string,
  marketType: MarketType = 'FUTURES',
): QueryHandle<'kline', 'searchSymbols'> =>
  trpc.kline.searchSymbols.useQuery(
    { query, marketType },
    { enabled: query.length >= SHORTEST_SEARCH },
  );
