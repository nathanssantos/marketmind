import type { Kline } from '@marketmind/types';

export type PatternCategory =
  | 'reversal-single'
  | 'reversal-multi'
  | 'continuation'
  | 'indecision';

export type PatternSentiment = 'bullish' | 'bearish' | 'neutral';

export interface PatternParamDef {
  key: string;
  label: string;
  type: 'number';
  default: number;
  min?: number;
  max?: number;
  step?: number;
  description?: string;
}

type PatternLength = 1 | 2 | 3 | 4 | 5;

export interface PatternDefinition {
  id: string;
  label: string;
  category: PatternCategory;
  sentiment: PatternSentiment;
  bars: PatternLength;
  params: PatternParamDef[];
  constraints: string[];
  description?: string;
}

export type PatternParams = Record<string, number>;

export interface PatternHit {
  index: number;
  patternId: string;
  label: string;
  sentiment: PatternSentiment;
}

export type PatternBarWindow = readonly Kline[];
