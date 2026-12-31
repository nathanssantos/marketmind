const PRICE_DECIMALS_FROM = [
  { price: 1000, decimals: 2 },
  { price: 10, decimals: 3 },
  { price: 1, decimals: 4 },
  { price: 0.01, decimals: 5 },
];

const QUANTITY_DECIMALS_FROM = [
  { quantity: 100, decimals: 0 },
  { quantity: 1, decimals: 2 },
  { quantity: 0.001, decimals: 4 },
];

const FINEST_DECIMALS = 6;

const isPositive = (value: number): boolean => Number.isFinite(value) && value > 0;

const floorTo = (value: number, decimals: number): string => {
  const factor = 10 ** decimals;
  return (Math.floor(value * factor) / factor).toFixed(decimals);
};

const floorToStep = (quantity: number, stepSize: number): string => {
  const stepDecimals = Math.max(0, -Math.floor(Math.log10(stepSize)));
  return (Math.floor(quantity / stepSize) * stepSize).toFixed(stepDecimals);
};

export const parseDecimal = (value: string | number): number => (typeof value === 'string' ? parseFloat(value) : value);

export const parsePrice = parseDecimal;

export const roundTradingPrice = (price: number): string =>
  price.toFixed(PRICE_DECIMALS_FROM.find((band) => price >= band.price)?.decimals ?? FINEST_DECIMALS);

export const roundTradingQty = (quantity: number, stepSize?: number): string => {
  if (!isPositive(quantity)) return (0).toFixed(FINEST_DECIMALS);
  if (stepSize && stepSize > 0) return floorToStep(quantity, stepSize);
  return floorTo(quantity, QUANTITY_DECIMALS_FROM.find((band) => quantity >= band.quantity)?.decimals ?? FINEST_DECIMALS);
};
