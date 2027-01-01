import type { Kline } from '@marketmind/types';
import { evaluatePatternExpression } from './evaluator';
import { parsePatternExpression, type Expr } from './parser';
import type { PatternDefinition, PatternHit, PatternParams } from './types';

export interface CompiledPattern {
  definition: PatternDefinition;
  params: PatternParams;
  constraints: Expr[];
}

export const compilePattern = (definition: PatternDefinition, paramOverrides: PatternParams = {}): CompiledPattern => ({
  definition,
  params: { ...Object.fromEntries(definition.params.map((param) => [param.key, param.default])), ...paramOverrides },
  constraints: definition.constraints.map(parsePatternExpression),
});

const hitsOf = ({ definition, params, constraints }: CompiledPattern, closedKlines: readonly Kline[]): PatternHit[] =>
  closedKlines.flatMap((_, index) => {
    if (index < definition.bars - 1) return [];
    const newestFirst = closedKlines.slice(index - definition.bars + 1, index + 1).reverse();
    if (!constraints.every((constraint) => evaluatePatternExpression(constraint, newestFirst, params))) return [];
    return [{ index, patternId: definition.id, label: definition.label, sentiment: definition.sentiment }];
  });

export const detectPatterns = (klines: readonly Kline[], compiled: readonly CompiledPattern[]): PatternHit[] => {
  const closedKlines = klines.slice(0, -1);
  return compiled
    .flatMap((pattern) => hitsOf(pattern, closedKlines))
    .sort((first, second) => first.index - second.index || first.patternId.localeCompare(second.patternId));
};
