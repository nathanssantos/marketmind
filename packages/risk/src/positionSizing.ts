
export const roundQuantity = (quantity: number): number => {
  if (quantity < 1) return Math.floor(quantity * 100000) / 100000;
  if (quantity < 10) return Math.floor(quantity * 1000) / 1000;
  return Math.floor(quantity * 100) / 100;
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
