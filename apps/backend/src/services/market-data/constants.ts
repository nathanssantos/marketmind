export const PRICE_BIN_SIZES = [
  { minPrice: 10_000, binSize: 10 },
  { minPrice: 1_000, binSize: 1 },
  { minPrice: 100, binSize: 0.1 },
  { minPrice: 10, binSize: 0.01 },
  { minPrice: 1, binSize: 0.001 },
] as const;

export const SMALLEST_PRICE_BIN_SIZE = 0.0001;

export const COMMON_LEVERAGES = [5, 10, 25, 50, 100] as const;

export const TOP_COINS_CACHE_MINUTES = 5;

export const AVAILABLE_SYMBOLS_CACHE_MINUTES = 5;
