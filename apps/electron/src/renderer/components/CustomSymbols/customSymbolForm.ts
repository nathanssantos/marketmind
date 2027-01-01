import type { RouterInputs } from '@renderer/services/trpc';

type CustomSymbolInput = RouterInputs['customSymbol']['create'];

export const CUSTOM_SYMBOL_CATEGORIES = ['politics', 'defi', 'gaming', 'ai', 'other'] as const;
export const WEIGHTING_METHODS = ['EQUAL', 'MARKET_CAP', 'CAPPED_MARKET_CAP', 'SQRT_MARKET_CAP', 'MANUAL'] as const;
export const FEWEST_COMPONENTS = 2;

const REBALANCE_INTERVAL_DAYS = 30;

export interface CustomSymbolComponent {
  symbol: string;
  marketType: 'SPOT' | 'FUTURES';
  coingeckoId: string;
}

export interface CustomSymbolForm {
  symbol: string;
  name: string;
  category: typeof CUSTOM_SYMBOL_CATEGORIES[number];
  weightingMethod: typeof WEIGHTING_METHODS[number];
  capPercent: number;
  baseValue: number;
  components: CustomSymbolComponent[];
}

export const EMPTY_COMPONENT: CustomSymbolComponent = { symbol: '', marketType: 'FUTURES', coingeckoId: '' };

export const BLANK_IDENTITY: Pick<CustomSymbolForm, 'symbol' | 'name' | 'components'> = {
  symbol: '',
  name: '',
  components: [EMPTY_COMPONENT, EMPTY_COMPONENT],
};

export const NEW_CUSTOM_SYMBOL: CustomSymbolForm = {
  ...BLANK_IDENTITY,
  category: 'other',
  weightingMethod: 'CAPPED_MARKET_CAP',
  capPercent: 40,
  baseValue: 100,
};

const CATEGORY_COLORS: Record<string, string> = { politics: 'purple', defi: 'blue', gaming: 'green', ai: 'orange', other: 'gray' };

export const categoryColor = (category: string): string => CATEGORY_COLORS[category] ?? 'gray';

export const isCustomSymbolComplete = ({ symbol, name, components }: CustomSymbolForm): boolean =>
  !!symbol && !!name && components.every((component) => !!component.symbol);

export const customSymbolInputOf = ({ capPercent, components, ...form }: CustomSymbolForm): CustomSymbolInput => ({
  ...form,
  capPercent: form.weightingMethod === 'CAPPED_MARKET_CAP' ? capPercent : undefined,
  rebalanceIntervalDays: REBALANCE_INTERVAL_DAYS,
  components: components.map((component) => ({ ...component, coingeckoId: component.coingeckoId || undefined })),
});
