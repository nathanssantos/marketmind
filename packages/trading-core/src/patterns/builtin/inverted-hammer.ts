import type { PatternDefinition } from '../types';
import { LONG_UPPER_WICK } from './longWickShapes';

export const INVERTED_HAMMER: PatternDefinition = {
  id: 'inverted-hammer',
  label: 'Inverted Hammer',
  sentiment: 'bullish',
  ...LONG_UPPER_WICK,
  description: 'Long upper wick, small body near the bottom, marginal lower wick. Bullish reversal context required (downtrend).',
};
