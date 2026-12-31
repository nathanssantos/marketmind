import type { PatternDefinition } from '../types';
import { LONG_LOWER_WICK } from './longWickShapes';

export const HAMMER: PatternDefinition = {
  id: 'hammer',
  label: 'Hammer',
  sentiment: 'bullish',
  ...LONG_LOWER_WICK,
  description: 'Long lower wick, small body near the top, marginal upper wick. Bullish reversal at support.',
};
