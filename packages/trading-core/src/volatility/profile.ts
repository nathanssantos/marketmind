import type { VolatilityProfile } from '@marketmind/types';

type ProfileBand = Omit<VolatilityProfile, 'atrPercent'> & { belowAtrPercent: number };

const BANDS_CALMEST_FIRST: ProfileBand[] = [
  { belowAtrPercent: 1, level: 'LOW', atrMultiplier: 2, minTrailingDistance: 0.003 },
  { belowAtrPercent: 2, level: 'MEDIUM', atrMultiplier: 2.5, minTrailingDistance: 0.004 },
  { belowAtrPercent: 3, level: 'HIGH', atrMultiplier: 3, minTrailingDistance: 0.005 },
  { belowAtrPercent: 4, level: 'VERY_HIGH', atrMultiplier: 3.5, minTrailingDistance: 0.006 },
];

const EXTREME = {
  FROM_ATR_PERCENT: 4,
  MIN_MULTIPLIER: 4,
  MAX_MULTIPLIER: 5,
  MULTIPLIER_PER_ATR_PERCENT: 0.25,
  MIN_TRAILING_DISTANCE: 0.007,
} as const;

export const calculateATRPercent = (atr: number, price: number): number => (price <= 0 ? 0 : (atr / price) * 100);

export const getVolatilityProfile = (atrPercent: number): VolatilityProfile => {
  const band = BANDS_CALMEST_FIRST.find(({ belowAtrPercent }) => atrPercent < belowAtrPercent);
  if (band) {
    const { level, atrMultiplier, minTrailingDistance } = band;
    return { level, atrPercent, atrMultiplier, minTrailingDistance };
  }

  const multiplier = EXTREME.MIN_MULTIPLIER + (atrPercent - EXTREME.FROM_ATR_PERCENT) * EXTREME.MULTIPLIER_PER_ATR_PERCENT;
  return {
    level: 'EXTREME',
    atrPercent,
    atrMultiplier: Math.min(EXTREME.MAX_MULTIPLIER, multiplier),
    minTrailingDistance: EXTREME.MIN_TRAILING_DISTANCE,
  };
};
