import type { FuturesPosition, PositionSide } from '@marketmind/types';
import { isPositive } from '../../utils/is-positive';
import { mapBinanceErrorToTRPC } from '../binance/binance-error-handler';
import { roundToDecimals } from '../../utils/formatters';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';

interface PositionRead {
  symbol: string;
  read: () => Promise<FuturesPosition | null>;
}

export interface BookedEntry {
  entryPrice: number;
  quantity: number;
}

interface ClosedPosition {
  symbol: string;
  entries: BookedEntry[];
  closedQuantity: number;
  exchangeEntryPrice: string;
}

export const sumOf = (values: number[]): number => roundToDecimals(values.reduce((sum, value) => sum + value, 0));

export const holdsSide = (position: FuturesPosition | null, side: PositionSide): position is FuturesPosition => {
  const amount = parseFloat(position?.positionAmt ?? '0');
  return side === 'LONG' ? amount > 0 : amount < 0;
};

export const readPositionToClose = async ({ symbol, read }: PositionRead): Promise<FuturesPosition | null> => {
  try {
    return await withinReadLimit(read());
  } catch (error) {
    logger.warn({ symbol, error: serializeError(error) }, 'Position to close could not be read, reading it once more');
  }

  try {
    return await withinReadLimit(read());
  } catch (error) {
    throw mapBinanceErrorToTRPC(error);
  }
};

export const readStepSizeToClose = async (symbol: string): Promise<string | undefined> => {
  try {
    const symbolFilters = await withinReadLimit(getMinNotionalFilterService().getSymbolFilters('FUTURES'));
    return symbolFilters.get(symbol)?.stepSize.toString();
  } catch (error) {
    logger.warn({ symbol, error: serializeError(error) }, 'Step size could not be read, closing the size exactly as the exchange reports it');
    return undefined;
  }
};

export const splitQuantity = (weights: number[], total: number): number[] => {
  const sumOfWeights = sumOf(weights);
  if (sumOfWeights === 0) return weights.map(() => 0);
  const allButLast = weights.slice(0, -1).map((weight) => roundToDecimals((weight * total) / sumOfWeights));
  return [...allButLast, roundToDecimals(total - sumOf(allButLast))];
};

export const bookEntriesAtClosedQuantity = ({ symbol, entries, closedQuantity, exchangeEntryPrice }: ClosedPosition): BookedEntry[] => {
  const storedQuantity = sumOf(entries.map(({ quantity }) => quantity));
  const closed = roundToDecimals(closedQuantity);
  if (storedQuantity === closed || storedQuantity === 0) return entries;

  const pricePaidOnExchange = parseFloat(exchangeEntryPrice);
  const closedMoreThanStored = closed > storedQuantity;
  if (closedMoreThanStored && !isPositive(pricePaidOnExchange)) {
    logger.warn({ symbol, storedQuantity, closedQuantity: closed }, 'The exchange closed more than the app had stored and gave no entry price, so the result is an estimate at the stored entry prices');
  }
  const priceOfEveryEntry = closedMoreThanStored && isPositive(pricePaidOnExchange) ? pricePaidOnExchange : null;

  const quantities = splitQuantity(entries.map(({ quantity }) => quantity), closed);
  return entries.map(({ entryPrice, quantity }, index) => ({
    entryPrice: priceOfEveryEntry ?? entryPrice,
    quantity: quantities[index] ?? quantity,
  }));
};
