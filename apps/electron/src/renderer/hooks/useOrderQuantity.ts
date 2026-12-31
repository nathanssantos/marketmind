import type { ExchangeId, MarketType } from '@marketmind/types';
import { useCallback } from 'react';
import { useActiveWallet } from './useActiveWallet';
import { useIsCustomSymbol } from './useIsCustomSymbol';
import { useQuickTradeStore } from '../store/quickTradeStore';
import { trpc } from '../utils/trpc';
import { computeOrderQuantity, shareOfHolding } from './orderSizing';

export interface UseOrderQuantityResult {
  getQuantity: (price: number) => string;
  getShareOfHolding: (held: number) => string;
  leverage: number;
  balance: number;
  sizePercent: number;
  stepSize: number;
  tickSize: number;
  minNotional: number;
  isReady: boolean;
  notReadyReason: string | null;
}

export interface OrderQuantityOptions {
  exchange?: ExchangeId;
  takerFee?: number;
}

export const useOrderQuantity = (symbol: string | undefined, marketType: MarketType | undefined, options: OrderQuantityOptions = {}): UseOrderQuantityResult => {
  const { activeWallet } = useActiveWallet();
  const sizePercent = useQuickTradeStore((s) => s.sizePercent);

  const balance = parseFloat(activeWallet?.currentBalance ?? '0');
  const isFutures = marketType === 'FUTURES';
  const isCustomSymbol = useIsCustomSymbol(symbol);

  const {
    data: symbolLeverage,
    isLoading: isLoadingLeverage,
    error: leverageError,
  } = trpc.futuresTrading.getSymbolLeverage.useQuery(
    { walletId: activeWallet?.id!, symbol: symbol ?? '' },
    { enabled: !!activeWallet?.id && !!symbol && isFutures && !isCustomSymbol, retry: 1 },
  );

  const { data: symbolFilters } = trpc.trading.getSymbolFilters.useQuery(
    { symbol: symbol ?? '', marketType: marketType ?? 'FUTURES', exchange: options.exchange ?? 'BINANCE' },
    { enabled: !!symbol, staleTime: 60 * 60 * 1000 },
  );
  const stepSize = symbolFilters?.stepSize ?? 0;
  const tickSize = symbolFilters?.tickSize ?? 0;
  const minNotional = symbolFilters?.minNotional ?? 0;

  let notReadyReason: string | null = null;
  if (!activeWallet?.id) notReadyReason = 'No active wallet';
  else if (!symbol) notReadyReason = 'No symbol selected';
  else if (balance <= 0) notReadyReason = 'Wallet balance is zero';
  else if (isFutures && isLoadingLeverage) notReadyReason = 'Loading leverage…';
  else if (isFutures && leverageError) notReadyReason = leverageError.message ?? 'Could not read leverage';
  else if (isFutures && (symbolLeverage?.leverage ?? 0) <= 0) notReadyReason = 'Leverage unavailable for this symbol';

  const isReady = notReadyReason === null;
  const leverage = isFutures ? (symbolLeverage?.leverage ?? 1) : 1;

  const getQuantity = useCallback((price: number): string => {
    if (!isReady) return '0';
    return computeOrderQuantity({ balance, leverage, isFutures, sizePercent, price, stepSize, ...(options.takerFee !== undefined ? { takerFee: options.takerFee } : {}) });
  }, [balance, sizePercent, leverage, isFutures, stepSize, isReady, options.takerFee]);

  const getShareOfHolding = useCallback((held: number): string => shareOfHolding({ held, sizePercent, stepSize }), [sizePercent, stepSize]);

  return {
    getQuantity,
    getShareOfHolding,
    leverage,
    balance,
    sizePercent,
    stepSize,
    tickSize,
    minNotional,
    isReady,
    notReadyReason,
  };
};
