import type { AssetClass, MarketType } from '@marketmind/types';
import type { QueryHandle } from '../services/trpc';
import { trpc } from '../utils/trpc';

const SHORTEST_SEARCH = 2;

export const useSearchSymbols = (
  query: string,
  marketType: MarketType = 'FUTURES',
  assetClass: AssetClass = 'CRYPTO',
): QueryHandle<'kline', 'searchSymbols'> =>
  trpc.kline.searchSymbols.useQuery(
    { query, marketType, assetClass },
    { enabled: query.length >= SHORTEST_SEARCH },
  );
