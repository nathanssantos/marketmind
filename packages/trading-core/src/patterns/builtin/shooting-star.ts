import type { PatternDefinition } from '../types';
import { LONG_UPPER_WICK } from './longWickShapes';

export const SHOOTING_STAR: PatternDefinition = {
  id: 'shooting-star',
  label: 'Shooting Star',
  sentiment: 'bearish',
  ...LONG_UPPER_WICK,
  description: 'Long upper wick, small body near the lows, marginal lower wick. Bearish reversal at resistance.',
};
