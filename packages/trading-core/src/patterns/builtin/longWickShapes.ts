import type { PatternDefinition } from '../types';

type Shape = Pick<PatternDefinition, 'category' | 'bars' | 'params' | 'constraints'>;

export const LONG_LOWER_WICK: Shape = {
  category: 'reversal-single',
  bars: 1,
  params: [
    { key: 'wickRatio', label: 'Min lower wick / body', type: 'number', default: 2.0, min: 1.5, max: 4.0, step: 0.1 },
    { key: 'topWickRatio', label: 'Max upper wick / body', type: 'number', default: 0.3, min: 0.0, max: 1.0, step: 0.05 },
  ],
  constraints: [
    'body(b0) > 0',
    'lowerWick(b0) >= params.wickRatio * body(b0)',
    'upperWick(b0) <= params.topWickRatio * body(b0)',
  ],
};

export const LONG_UPPER_WICK: Shape = {
  category: 'reversal-single',
  bars: 1,
  params: [
    { key: 'wickRatio', label: 'Min upper wick / body', type: 'number', default: 2.0, min: 1.5, max: 4.0, step: 0.1 },
    { key: 'bottomWickRatio', label: 'Max lower wick / body', type: 'number', default: 0.3, min: 0.0, max: 1.0, step: 0.05 },
  ],
  constraints: [
    'body(b0) > 0',
    'upperWick(b0) >= params.wickRatio * body(b0)',
    'lowerWick(b0) <= params.bottomWickRatio * body(b0)',
  ],
};
