export const firstRowOf = <Row>(rows: readonly Row[]): Row => {
  const [row] = rows;
  if (row === undefined) throw new Error('The database returned no row for a write');
  return row;
};
