export type SettingsTabId =
  | 'account'
  | 'security'
  | 'notifications'
  | 'chart'
  | 'autoTrading'
  | 'indicators'
  | 'data'
  | 'about';

export type ModalId =
  | 'settings'
  | 'orders'
  | 'backtest'
  | 'screener'
  | 'analytics'
  | 'startWatchers'
  | 'createWallet'
  | 'addWatcher'
  | 'importProfile'
  | 'tradingProfiles';

export type SidebarId =
  | 'trading'
  | 'autoTrading'
  | 'market'
  | 'orderFlow';

export type Theme = 'light' | 'dark';

export const SETTINGS_TABS: SettingsTabId[] = [
  'account', 'security', 'notifications',
  'chart',
  'autoTrading', 'indicators',
  'data', 'about',
];

export const MODALS: ModalId[] = [
  'settings', 'orders', 'backtest', 'screener', 'analytics',
  'createWallet', 'tradingProfiles', 'importProfile',
  'addWatcher', 'startWatchers',
];

export const SIDEBARS: SidebarId[] = ['trading', 'autoTrading', 'market', 'orderFlow'];
