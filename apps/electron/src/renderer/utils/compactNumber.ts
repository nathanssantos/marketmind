const TRILLIONS = { size: 1_000_000_000_000, suffix: 'T' };

const UNITS = [
  { size: 1_000_000_000, suffix: 'B' },
  { size: 1_000_000, suffix: 'M' },
  { size: 1_000, suffix: 'K' },
];

interface CompactNumberOptions {
  decimals: number;
  decimalsBelowThousand: number;
  hasTrillions?: boolean;
}

export const formatCompactNumber = (
  value: number,
  { decimals, decimalsBelowThousand, hasTrillions = false }: CompactNumberOptions,
): string => {
  const unit = (hasTrillions ? [TRILLIONS, ...UNITS] : UNITS).find(({ size }) => value >= size);
  return unit ? `${(value / unit.size).toFixed(decimals)}${unit.suffix}` : value.toFixed(decimalsBelowThousand);
};
