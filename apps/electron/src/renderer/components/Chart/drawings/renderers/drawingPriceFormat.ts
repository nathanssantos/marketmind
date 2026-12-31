const DECIMALS_FROM_ONE_THOUSAND = 2;
const DECIMALS_FROM_ONE = 4;

export const formatDrawingPrice = (price: number, decimalsBelowOne: number): string => {
  if (price >= 1000) return price.toFixed(DECIMALS_FROM_ONE_THOUSAND);
  if (price >= 1) return price.toFixed(DECIMALS_FROM_ONE);
  return price.toFixed(decimalsBelowOne);
};
