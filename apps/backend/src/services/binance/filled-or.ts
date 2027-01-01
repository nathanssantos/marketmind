export const filledOr = <Value>(value: Value | '' | null | undefined, fallback: Value): Value =>
  value === undefined || value === null || value === '' ? fallback : value;
