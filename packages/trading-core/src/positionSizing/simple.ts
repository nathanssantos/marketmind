
export const roundQuantity = (quantity: number): number => {
  if (quantity < 1) return Math.floor(quantity * 100000) / 100000;
  if (quantity < 10) return Math.floor(quantity * 1000) / 1000;
  return Math.floor(quantity * 100) / 100;
};
