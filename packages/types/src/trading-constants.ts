import type { WalletCurrency } from './trading';

export const SELECTABLE_CURRENCIES: readonly WalletCurrency[] = ['USDT', 'USD', 'BRL', 'EUR'] as const;

export const LEVERAGE_PRESETS = [1, 2, 3, 5, 10, 20, 50, 75, 100, 125] as const;

export const REG_T_INITIAL_MARGIN = 0.5 as const;
export const REG_T_MAINTENANCE_MARGIN = 0.25 as const;
