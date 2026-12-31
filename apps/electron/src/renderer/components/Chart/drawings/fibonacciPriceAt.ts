interface FibonacciLeg {
  lowPrice: number;
  highPrice: number;
  direction: 'up' | 'down';
}

export const fibonacciPriceAt = ({ lowPrice, highPrice, direction }: FibonacciLeg, level: number): number => {
  const range = highPrice - lowPrice;
  if (level <= 1) return direction === 'up' ? lowPrice + range * level : highPrice - range * level;
  return direction === 'up' ? highPrice + range * (level - 1) : lowPrice - range * (level - 1);
};
