import { create } from 'zustand';
import { savePreferenceOnceHydrated } from './savePreference';

export type OrdersFilterOption = 'all' | 'pending' | 'active' | 'filled' | 'closed' | 'cancelled' | 'expired';
export type OrdersSortOption = 'newest' | 'oldest' | 'symbol-asc' | 'symbol-desc' | 'quantity-desc' | 'quantity-asc' | 'pnl-desc' | 'pnl-asc' | 'price-desc' | 'price-asc';
export type AnalyticsPeriod = 'day' | 'week' | 'month' | 'all';
export type PortfolioFilterOption = 'all' | 'long' | 'short' | 'profitable' | 'losing';
export type PortfolioSortOption = 'newest' | 'oldest' | 'pnl-desc' | 'pnl-asc' | 'size-desc' | 'size-asc' | 'symbol-asc' | 'symbol-desc' | 'exposure-desc' | 'exposure-asc';
type ViewMode = 'cards' | 'table';
type TableSortDirection = 'asc' | 'desc';

const saveUI = (key: string, value: unknown): void => savePreferenceOnceHydrated('ui', key, value);

const HYDRATE_KEYS = [
  'activeWalletId',
  'ordersFilterStatus', 'ordersSortBy', 'performancePeriod',
  'portfolioFilterOption', 'portfolioSortBy', 'ordersViewMode', 'portfolioViewMode',
  'ordersTableSortKey', 'ordersTableSortDirection', 'portfolioTableSortKey', 'portfolioTableSortDirection',
  'watchersTableSortKey', 'watchersTableSortDirection', 'showEventRow', 'enableShiftAltOrderEntry',
  'isAnalyticsOpen',
] as const;

interface UIState {
  hydrate: (data: Record<string, unknown>) => void;

  activeWalletId: string | null;
  setActiveWalletId: (id: string | null) => void;

  ordersFilterStatus: OrdersFilterOption;
  setOrdersFilterStatus: (filter: OrdersFilterOption) => void;

  ordersSortBy: OrdersSortOption;
  setOrdersSortBy: (sort: OrdersSortOption) => void;

  performancePeriod: AnalyticsPeriod;
  setPerformancePeriod: (period: AnalyticsPeriod) => void;

  portfolioFilterOption: PortfolioFilterOption;
  setPortfolioFilterOption: (filter: PortfolioFilterOption) => void;

  portfolioSortBy: PortfolioSortOption;
  setPortfolioSortBy: (sort: PortfolioSortOption) => void;

  ordersViewMode: ViewMode;
  setOrdersViewMode: (mode: ViewMode) => void;

  portfolioViewMode: ViewMode;
  setPortfolioViewMode: (mode: ViewMode) => void;

  ordersTableSortKey: string;
  ordersTableSortDirection: TableSortDirection;
  setOrdersTableSort: (key: string, direction: TableSortDirection) => void;

  portfolioTableSortKey: string;
  portfolioTableSortDirection: TableSortDirection;
  setPortfolioTableSort: (key: string, direction: TableSortDirection) => void;

  watchersTableSortKey: string;
  watchersTableSortDirection: TableSortDirection;
  setWatchersTableSort: (key: string, direction: TableSortDirection) => void;

  showEventRow: boolean;
  setShowEventRow: (show: boolean) => void;

  enableShiftAltOrderEntry: boolean;
  setEnableShiftAltOrderEntry: (enabled: boolean) => void;

  isAnalyticsOpen: boolean;
  setAnalyticsOpen: (open: boolean) => void;
  toggleAnalytics: () => void;

  isOrdersDialogOpen: boolean;
  setOrdersDialogOpen: (open: boolean) => void;

  isWalletsDialogOpen: boolean;
  setWalletsDialogOpen: (open: boolean) => void;

  isTradingProfilesDialogOpen: boolean;
  setTradingProfilesDialogOpen: (open: boolean) => void;
}

export const useUIStore = create<UIState>()(
  (set) => ({
    hydrate: (data) => {
      const updates: Record<string, unknown> = {};
      for (const key of HYDRATE_KEYS) {
        if (key in data) updates[key] = data[key];
      }
      if (Object.keys(updates).length > 0) set(updates as unknown as Partial<UIState>);
    },

    activeWalletId: null,
    setActiveWalletId: (id) => { set({ activeWalletId: id }); saveUI('activeWalletId', id); },

    ordersFilterStatus: 'closed',
    setOrdersFilterStatus: (filter) => { set({ ordersFilterStatus: filter }); saveUI('ordersFilterStatus', filter); },

    ordersSortBy: 'newest',
    setOrdersSortBy: (sort) => { set({ ordersSortBy: sort }); saveUI('ordersSortBy', sort); },

    performancePeriod: 'all',
    setPerformancePeriod: (period) => { set({ performancePeriod: period }); saveUI('performancePeriod', period); },

    portfolioFilterOption: 'all',
    setPortfolioFilterOption: (filter) => { set({ portfolioFilterOption: filter }); saveUI('portfolioFilterOption', filter); },

    portfolioSortBy: 'newest',
    setPortfolioSortBy: (sort) => { set({ portfolioSortBy: sort }); saveUI('portfolioSortBy', sort); },

    ordersViewMode: 'table',
    setOrdersViewMode: (mode) => { set({ ordersViewMode: mode }); saveUI('ordersViewMode', mode); },

    portfolioViewMode: 'table',
    setPortfolioViewMode: (mode) => { set({ portfolioViewMode: mode }); saveUI('portfolioViewMode', mode); },

    ordersTableSortKey: 'createdAt',
    ordersTableSortDirection: 'desc',
    setOrdersTableSort: (key, direction) => {
      set({ ordersTableSortKey: key, ordersTableSortDirection: direction });
      saveUI('ordersTableSortKey', key);
      saveUI('ordersTableSortDirection', direction);
    },

    portfolioTableSortKey: 'pnl',
    portfolioTableSortDirection: 'desc',
    setPortfolioTableSort: (key, direction) => {
      set({ portfolioTableSortKey: key, portfolioTableSortDirection: direction });
      saveUI('portfolioTableSortKey', key);
      saveUI('portfolioTableSortDirection', direction);
    },

    watchersTableSortKey: 'symbol',
    watchersTableSortDirection: 'asc',
    setWatchersTableSort: (key, direction) => {
      set({ watchersTableSortKey: key, watchersTableSortDirection: direction });
      saveUI('watchersTableSortKey', key);
      saveUI('watchersTableSortDirection', direction);
    },

    showEventRow: false,
    setShowEventRow: (show) => { set({ showEventRow: show }); saveUI('showEventRow', show); },

    enableShiftAltOrderEntry: true,
    setEnableShiftAltOrderEntry: (enabled) => { set({ enableShiftAltOrderEntry: enabled }); saveUI('enableShiftAltOrderEntry', enabled); },

    isAnalyticsOpen: false,
    setAnalyticsOpen: (open) => { set({ isAnalyticsOpen: open }); saveUI('isAnalyticsOpen', open); },
    toggleAnalytics: () => set((state) => {
      const val = !state.isAnalyticsOpen;
      saveUI('isAnalyticsOpen', val);
      return { isAnalyticsOpen: val };
    }),

    isOrdersDialogOpen: false,
    setOrdersDialogOpen: (open) => set({ isOrdersDialogOpen: open }),

    isWalletsDialogOpen: false,
    setWalletsDialogOpen: (open) => set({ isWalletsDialogOpen: open }),

    isTradingProfilesDialogOpen: false,
    setTradingProfilesDialogOpen: (open) => set({ isTradingProfilesDialogOpen: open }),
  })
);
