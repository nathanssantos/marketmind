import {
  PatternParseError,
  compilePattern,
  detectPatterns,
  parsePatternExpression,
  type PatternDefinition,
} from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';

export type PatternForm = Required<PatternDefinition>;

export interface PatternFormSectionProps {
  form: PatternForm;
  onChange: (patch: Partial<PatternForm>) => void;
}

const NEW_PATTERN: PatternForm = {
  id: '',
  label: '',
  category: 'reversal-single',
  sentiment: 'bullish',
  bars: 1,
  params: [],
  constraints: ['body(b0) > 0'],
  description: '',
};

const PREVIEW_BAR_COUNT = 200;

const slugify = (label: string): string =>
  label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-pattern';

export const patternFormOf = (definition?: PatternDefinition): PatternForm => ({ ...NEW_PATTERN, ...definition });

export const definitionOf = ({ description, ...form }: PatternForm): PatternDefinition => ({
  ...form,
  id: form.id || slugify(form.label),
  label: form.label.trim(),
  constraints: form.constraints.map((constraint) => constraint.trim()).filter(Boolean),
  ...(description.trim() ? { description: description.trim() } : {}),
});

type ConstraintProblem = { textKey: string } | { detail: string };

export const constraintProblem = (constraint: string): ConstraintProblem | null => {
  const expression = constraint.trim();
  if (!expression) return { textKey: 'chart.patterns.dialog.constraintRequired' };
  try {
    parsePatternExpression(expression);
    return null;
  } catch (error) {
    return error instanceof PatternParseError
      ? { detail: error.message }
      : { textKey: 'chart.patterns.dialog.constraintInvalid' };
  }
};

export const canSavePattern = ({ label, constraints }: PatternForm): boolean =>
  label.trim().length > 0 && constraints.length > 0 && constraints.every((constraint) => constraintProblem(constraint) === null);

interface PatternPreview {
  barCount: number;
  matchCount: number | null;
}

const countMatches = (form: PatternForm, klines: Kline[]): number | null => {
  if (form.constraints.length === 0 || form.constraints.some((constraint) => constraintProblem(constraint) !== null)) return null;
  try {
    return detectPatterns(klines, [compilePattern(definitionOf(form))]).length;
  } catch {
    return null;
  }
};

export const previewPattern = (form: PatternForm, klines: readonly Kline[] = []): PatternPreview | null => {
  if (klines.length < 2) return null;
  const previewed = klines.slice(-PREVIEW_BAR_COUNT);
  return { barCount: previewed.length, matchCount: countMatches(form, previewed) };
};
