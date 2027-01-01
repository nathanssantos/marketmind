import type { PatternDefinition } from '../types';
import { LONG_LOWER_WICK } from './longWickShapes';

export const HANGING_MAN: PatternDefinition = {
  id: 'hanging-man',
  label: 'Hanging Man',
  sentiment: 'bearish',
  ...LONG_LOWER_WICK,
  description: 'Same shape as Hammer — long lower wick, small body, tiny upper wick — but appearing at the top of an uptrend signals exhaustion.',
};
