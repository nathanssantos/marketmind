import type { PositionSide } from '@marketmind/types';
import { averagePriceOf } from '../orderDragValidators';
import type { BackendExecution } from '../orderLineTypes';

export interface TrailingActivationUpdate {
  useIndividualConfig: true;
  trailingStopEnabled: true;
  trailingActivationPriceLong?: string;
  trailingActivationModeLong?: 'manual';
  trailingActivationPriceShort?: string;
  trailingActivationModeShort?: 'manual';
}

const averageEntryOf = (executions: BackendExecution[], side: PositionSide): number | null =>
  averagePriceOf(
    executions
      .filter((execution) => execution.side === side)
      .map(({ entryPrice, quantity }) => ({ price: parseFloat(entryPrice), quantity: parseFloat(quantity) })),
  );

const sideActivatedAt = (price: number, openExecutions: BackendExecution[]): PositionSide | null => {
  const longEntry = averageEntryOf(openExecutions, 'LONG');
  const shortEntry = averageEntryOf(openExecutions, 'SHORT');
  if (longEntry && price > longEntry) return 'LONG';
  if (shortEntry && price < shortEntry) return 'SHORT';
  if (longEntry) return 'LONG';
  return shortEntry ? 'SHORT' : null;
};

const ACTIVATION_OF_SIDE: Record<PositionSide, (price: string) => Partial<TrailingActivationUpdate>> = {
  LONG: (price) => ({ trailingActivationPriceLong: price, trailingActivationModeLong: 'manual' }),
  SHORT: (price) => ({ trailingActivationPriceShort: price, trailingActivationModeShort: 'manual' }),
};

export const trailingActivationAt = (price: number, openExecutions: BackendExecution[]): TrailingActivationUpdate => {
  const side = sideActivatedAt(price, openExecutions);
  return {
    useIndividualConfig: true,
    trailingStopEnabled: true,
    ...(side && ACTIVATION_OF_SIDE[side](price.toString())),
  };
};
