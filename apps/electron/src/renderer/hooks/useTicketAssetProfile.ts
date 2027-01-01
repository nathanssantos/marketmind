import type { MarketType } from '@marketmind/types';
import { useMemo } from 'react';
import { useActiveWallet } from './useActiveWallet';

export interface TicketAssetProfile {
  marketType: MarketType;
  isFutures: boolean;
  quoteCurrency: string;
}

const DEFAULT_QUOTE_CURRENCY = 'USDT';

export const useTicketAssetProfile = (marketType: MarketType): TicketAssetProfile => {
  const { activeWallet } = useActiveWallet();
  const quoteCurrency = activeWallet?.currency ?? DEFAULT_QUOTE_CURRENCY;
  return useMemo(() => ({ marketType, isFutures: marketType === 'FUTURES', quoteCurrency }), [marketType, quoteCurrency]);
};
