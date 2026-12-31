import { POPULAR_CRYPTO_SYMBOLS, POPULAR_STOCK_SYMBOLS, type SymbolInfo } from './popularSymbols';

export interface SymbolMarket {
  isFutures: boolean;
  isStocks: boolean;
}

const CRYPTO_QUOTE = 'USDT';
const STOCK_QUOTE = 'USD';

export const popularSymbolsOf = ({ isStocks }: Pick<SymbolMarket, 'isStocks'>): SymbolInfo[] =>
  (isStocks ? POPULAR_STOCK_SYMBOLS : POPULAR_CRYPTO_SYMBOLS);

export const baseAssetOf = (symbol: string, isStocks: boolean): string =>
  (isStocks ? symbol : symbol.replace(CRYPTO_QUOTE, ''));

const listedNames = ({ isFutures, isStocks }: SymbolMarket): Map<string, SymbolInfo> =>
  new Map(popularSymbolsOf({ isStocks: isStocks && !isFutures }).map((info) => [info.symbol, info]));

const infoFromTicker = (symbol: string, isStocks: boolean): SymbolInfo => {
  const baseAsset = baseAssetOf(symbol, isStocks);
  if (isStocks) return { symbol, displayName: symbol, baseAsset, quoteAsset: STOCK_QUOTE };
  return { symbol, displayName: `${baseAsset} / ${CRYPTO_QUOTE}`, baseAsset, quoteAsset: CRYPTO_QUOTE };
};

export const describeSymbols = (symbols: Iterable<string>, market: SymbolMarket): SymbolInfo[] => {
  const names = listedNames(market);
  return Array.from(symbols, (symbol) => names.get(symbol) ?? infoFromTicker(symbol, market.isStocks));
};

export const openPositionsFirst = (results: SymbolInfo[], openPositionSymbols: Set<string>): SymbolInfo[] => {
  const rank = ({ symbol }: SymbolInfo): number => (openPositionSymbols.has(symbol) ? 0 : 1);
  return [...results].sort((a, b) => rank(a) - rank(b));
};
