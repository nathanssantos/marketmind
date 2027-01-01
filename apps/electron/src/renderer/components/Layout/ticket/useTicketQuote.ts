import { useBookTicker } from '@renderer/hooks/useBookTicker';
import { usePricesForSymbols } from '@renderer/store/priceStore';
import { useMemo } from 'react';
import type { OrderSide } from './ticketOrder';

interface TicketQuote {
  midPrice: number;
  marketPrice: number;
}

export const useTicketQuote = (symbol: string, side: OrderSide): TicketQuote => {
  const { bidPrice, askPrice } = useBookTicker(symbol);
  const hasBothQuotes = bidPrice > 0 && askPrice > 0;
  const symbolsWithoutQuote = useMemo(() => (hasBothQuotes ? [] : [symbol]), [hasBothQuotes, symbol]);
  const lastPrice = usePricesForSymbols(symbolsWithoutQuote)[symbol] ?? 0;
  const priceToTake = side === 'BUY' ? askPrice : bidPrice;

  return {
    midPrice: hasBothQuotes ? (bidPrice + askPrice) / 2 : lastPrice,
    marketPrice: priceToTake > 0 ? priceToTake : lastPrice,
  };
};
