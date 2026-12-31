import type { TicketAssetProfile } from '@renderer/hooks/useTicketAssetProfile';
import type { RouterOutputs } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import type { OrderTypeChoice } from './ticketOrder';

const MARKET_STATUS_REFRESH_MS = 60_000;

interface StockOrder {
  symbol: string;
  profile: TicketAssetProfile;
  orderType: OrderTypeChoice;
  isSell: boolean;
  hasOpenPosition: boolean;
  opensShort: boolean;
}

interface StockMarket {
  marketStatus: RouterOutputs['stocks']['marketStatus'] | undefined;
  isNotShortable: boolean;
  isMarketClosed: boolean;
}

export const useStockMarket = ({ symbol, profile, orderType, isSell, hasOpenPosition, opensShort }: StockOrder): StockMarket => {
  const { data: marketStatus } = trpc.stocks.marketStatus.useQuery(undefined, {
    enabled: profile.isStocks,
    refetchInterval: MARKET_STATUS_REFRESH_MS,
  });
  const { data: shortability } = trpc.stocks.shortability.useQuery(
    { symbol },
    { enabled: profile.isStocks && isSell && !hasOpenPosition },
  );

  return {
    marketStatus,
    isNotShortable: profile.isStocks && opensShort && shortability?.known === true && !shortability.info.available,
    isMarketClosed: profile.isStocks && orderType === 'MARKET' && marketStatus?.isOpen === false,
  };
};

export const useStockCommission = (shares: number, price: number | null): number | null => {
  const { data } = trpc.stocks.commissionEstimate.useQuery(
    { shares: Math.max(1, Math.floor(shares)), price: price ?? 1 },
    { enabled: price !== null && shares > 0 },
  );
  return data ? data.commission : null;
};
