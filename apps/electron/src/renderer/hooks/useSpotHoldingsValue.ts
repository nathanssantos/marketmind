import type { MarketType } from '@marketmind/types';
import { usePricesForSymbols } from '@renderer/store/priceStore';
import { trpc } from '@renderer/utils/trpc';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import { useMemo } from 'react';
import { OPEN_EXECUTIONS_QUERY_INPUT } from './useSymbolOpenPosition';

interface SpotWallet {
  id: string;
  walletType?: string | null;
  marketType?: MarketType | null;
  exchange?: string | null;
}

export const useSpotHoldingsValue = (wallet: SpotWallet): number => {
  const { data: openTrades } = trpc.trading.getTradeExecutions.useQuery(
    { walletId: wallet.id, ...OPEN_EXECUTIONS_QUERY_INPUT },
    { enabled: isBinanceSpotAccount(wallet) },
  );
  const symbols = useMemo(() => [...new Set((openTrades ?? []).map(({ symbol }) => symbol))], [openTrades]);
  const prices = usePricesForSymbols(symbols);
  return (openTrades ?? []).reduce((total, { symbol, quantity, entryPrice }) => total + parseFloat(quantity) * (prices[symbol] ?? parseFloat(entryPrice)), 0);
};
