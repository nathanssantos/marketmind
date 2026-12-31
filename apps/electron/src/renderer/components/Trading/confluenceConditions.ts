import type { ConfluenceConditionDto } from '@marketmind/types';

export type ConfluenceConditionFields = Omit<ConfluenceConditionDto, 'id' | 'enabled' | 'order'>;

export const inOrder = (conditions: ConfluenceConditionDto[]): ConfluenceConditionDto[] =>
  conditions.toSorted((a, b) => a.order - b.order);

export const renumbered = (conditions: ConfluenceConditionDto[]): ConfluenceConditionDto[] =>
  conditions.map((condition, order) => ({ ...condition, order }));

export const swapped = (conditions: ConfluenceConditionDto[], index: number, otherIndex: number): ConfluenceConditionDto[] => {
  const condition = conditions[index];
  const other = conditions[otherIndex];
  return condition && other ? conditions.with(index, other).with(otherIndex, condition) : conditions;
};
