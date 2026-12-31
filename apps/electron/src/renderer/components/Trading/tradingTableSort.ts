export type SortDirection = 'asc' | 'desc';

export type RowComparators<Row> = Partial<Record<string, (a: Row, b: Row) => number>>;

export const directionAfterClick = (
  clickedKey: string,
  sorted: { key: string; direction: SortDirection },
  firstDirection: SortDirection = 'desc',
): SortDirection => {
  if (clickedKey !== sorted.key) return firstDirection;
  return sorted.direction === 'asc' ? 'desc' : 'asc';
};

export const sortRows = <Row>(
  rows: Row[],
  comparators: RowComparators<Row>,
  { key, direction }: { key: string; direction: SortDirection },
): Row[] => {
  const compare = comparators[key];
  if (!compare) return [...rows];
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => sign * compare(a, b));
};
