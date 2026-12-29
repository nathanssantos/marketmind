import { calculateATRPercent, getVolatilityProfile } from './profile';

export interface TrailingDistances {
  atrMultiplier: number;
  minTrailingDistancePercent: number;
}

export interface TrailingDistancesParams {
  isAdaptive: boolean;
  atr: number | undefined;
  price: number;
  fixed: TrailingDistances;
}

export const resolveTrailingDistances = ({ isAdaptive, atr, price, fixed }: TrailingDistancesParams): TrailingDistances => {
  if (!isAdaptive || !atr || atr <= 0 || price <= 0) {
    return { atrMultiplier: fixed.atrMultiplier, minTrailingDistancePercent: fixed.minTrailingDistancePercent };
  }

  const { atrMultiplier, minTrailingDistance } = getVolatilityProfile(calculateATRPercent(atr, price));
  return { atrMultiplier, minTrailingDistancePercent: minTrailingDistance };
};
