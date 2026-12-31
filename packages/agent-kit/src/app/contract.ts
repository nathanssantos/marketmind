export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const MARKET_TYPES = ['SPOT', 'FUTURES'] as const;
export type MarketType = (typeof MARKET_TYPES)[number];

export const SETTINGS_TABS = ['account', 'security', 'notifications', 'chart', 'autoTrading', 'indicators', 'data', 'about'] as const;
export type SettingsTabId = (typeof SETTINGS_TABS)[number];

export const MODALS = [
  'settings',
  'orders',
  'backtest',
  'screener',
  'analytics',
  'createWallet',
  'tradingProfiles',
  'importProfile',
  'addWatcher',
  'startWatchers',
] as const;
export type ModalId = (typeof MODALS)[number];

export const STORES = [
  'priceStore',
  'indicatorStore',
  'layoutStore',
  'drawingStore',
  'uiStore',
  'preferencesStore',
  'connectionStore',
  'screenerStore',
  'backtestDialogStore',
  'quickTradeStore',
  'panActivityStore',
] as const;
export type StoreId = (typeof STORES)[number];

export const STORE_DISPATCH_ALLOWLIST: Partial<Record<StoreId, readonly string[]>> = {
  uiStore: ['setOrdersDialogOpen', 'setAnalyticsOpen', 'setWalletsDialogOpen', 'setTradingProfilesDialogOpen'],
  screenerStore: ['setScreenerOpen', 'toggleScreener', 'setActivePresetId'],
  backtestDialogStore: ['openBacktest', 'closeBacktest', 'toggleBacktest'],
  preferencesStore: ['set'],
};

export type GlobalAction = 'openSettings' | 'closeAll' | 'navigateToSymbol' | 'setTimeframe' | 'setChartType' | 'setMarketType';
