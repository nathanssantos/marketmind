import { POPULAR_SYMBOLS, type SymbolInfo } from './popularSymbols';

const QUOTE_ASSET = 'USDT';

const POPULAR_BY_SYMBOL = new Map(POPULAR_SYMBOLS.map((info) => [info.symbol, info]));

export const baseAssetOf = (symbol: string): string => symbol.replace(QUOTE_ASSET, '');

const infoFromTicker = (symbol: string): SymbolInfo => {
  const baseAsset = baseAssetOf(symbol);
  return { symbol, displayName: `${baseAsset} / ${QUOTE_ASSET}`, baseAsset, quoteAsset: QUOTE_ASSET };
};

export const describeSymbols = (symbols: Iterable<string>): SymbolInfo[] =>
  Array.from(symbols, (symbol) => POPULAR_BY_SYMBOL.get(symbol) ?? infoFromTicker(symbol));

export const openPositionsFirst = (results: SymbolInfo[], openPositionSymbols: Set<string>): SymbolInfo[] => {
  const rank = ({ symbol }: SymbolInfo): number => (openPositionSymbols.has(symbol) ? 0 : 1);
  return [...results].sort((a, b) => rank(a) - rank(b));
};
