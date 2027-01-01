const PERCENT_DECIMALS = 2;

export const formatSignedPercent = (percent: number, decimals = PERCENT_DECIMALS): string =>
  `${percent >= 0 ? '+' : ''}${percent.toFixed(decimals)}%`;

export const resultPercentAt = (price: number, entryPrice: number, isLong: boolean): number => {
  const priceChange = isLong ? price - entryPrice : entryPrice - price;
  return (priceChange / entryPrice) * 100;
};
