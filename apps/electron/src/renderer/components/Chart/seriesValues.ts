export type ValueSeries = (number | null | undefined)[];

export const isValidValue = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined && !Number.isNaN(value);

export const lastValidValue = (values: ValueSeries, visibleStart: number, visibleEnd: number): number | null => {
  for (let index = visibleEnd - 1; index >= visibleStart; index--) {
    const value = values[index];
    if (isValidValue(value)) return value;
  }
  return null;
};
