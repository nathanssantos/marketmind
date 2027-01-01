
const DECIMALS_BELOW = [
  { quantity: 1, decimals: 5 },
  { quantity: 10, decimals: 3 },
];
const LARGE_QUANTITY_DECIMALS = 2;

export const roundQuantity = (quantity: number): number => {
  const decimals = DECIMALS_BELOW.find((band) => quantity < band.quantity)?.decimals ?? LARGE_QUANTITY_DECIMALS;
  const factor = 10 ** decimals;
  return Math.floor(quantity * factor) / factor;
};

export const calculatePositionSize = (
  equity: number,
  entryPrice: number,
  exposurePercent: number
): { quantity: number; positionValue: number } => {
  const positionValue = (equity * exposurePercent) / 100;
  const quantity = positionValue / entryPrice;

  return {
    quantity: roundQuantity(quantity),
    positionValue,
  };
};
