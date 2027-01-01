import type { MarketType } from '@marketmind/types';

export interface CustomSymbolComponentStream {
  symbol: string;
  marketType: MarketType;
}

export interface CustomSymbolSource {
  isCustomSymbol: (symbol: string) => boolean;
  getComponentSymbols: () => CustomSymbolComponentStream[];
}

let source: CustomSymbolSource | null = null;

export const registerCustomSymbols = (registered: CustomSymbolSource): void => {
  source = registered;
};

export const isCustomSymbol = (symbol: string | undefined): boolean =>
  symbol !== undefined && (source?.isCustomSymbol(symbol) ?? false);

export const customSymbolComponents = (): CustomSymbolComponentStream[] => source?.getComponentSymbols() ?? [];
