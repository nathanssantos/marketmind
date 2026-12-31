import { beforeEach, describe, expect, it } from 'vitest';
import { useUIStore } from './uiStore';

describe('uiStore', () => {
  beforeEach(() => {
    useUIStore.setState({
      ordersFilterStatus: 'pending',
      ordersSortBy: 'newest',
      performancePeriod: 'all',
      setupStatsPeriod: 'all',
    });
  });

  describe('activeWalletId', () => {
    it('should initialize with null', () => {
      const state = useUIStore.getState();
      expect(state.activeWalletId).toBeNull();
    });

    it('should update to a wallet id', () => {
      const { setActiveWalletId } = useUIStore.getState();
      setActiveWalletId('wallet-1');
      expect(useUIStore.getState().activeWalletId).toBe('wallet-1');
    });

    it('should reset to null', () => {
      const { setActiveWalletId } = useUIStore.getState();
      setActiveWalletId('wallet-1');
      setActiveWalletId(null);
      expect(useUIStore.getState().activeWalletId).toBeNull();
    });
  });

  describe('ordersFilterStatus', () => {
    it('should initialize with pending filter', () => {
      const state = useUIStore.getState();
      expect(state.ordersFilterStatus).toBe('pending');
    });

    it.each(['all', 'active', 'filled', 'closed', 'cancelled', 'expired'] as const)('should update to %s', (value) => {
      useUIStore.getState().setOrdersFilterStatus(value);
      expect(useUIStore.getState().ordersFilterStatus).toBe(value);
    });
  });

  describe('performancePeriod', () => {
    it('should initialize with all period', () => {
      const state = useUIStore.getState();
      expect(state.performancePeriod).toBe('all');
    });

    it.each(['day', 'week', 'month'] as const)('should update to %s', (value) => {
      useUIStore.getState().setPerformancePeriod(value);
      expect(useUIStore.getState().performancePeriod).toBe(value);
    });
  });

  describe('setupStatsPeriod', () => {
    it('should initialize with all period', () => {
      const state = useUIStore.getState();
      expect(state.setupStatsPeriod).toBe('all');
    });

    it.each(['day', 'week', 'month'] as const)('should update to %s', (value) => {
      useUIStore.getState().setSetupStatsPeriod(value);
      expect(useUIStore.getState().setupStatsPeriod).toBe(value);
    });
  });

  describe('Store Function Existence', () => {
    it('should expose all setter functions', () => {
      const state = useUIStore.getState();
      expect(typeof state.setActiveWalletId).toBe('function');
      expect(typeof state.setOrdersFilterStatus).toBe('function');
      expect(typeof state.setPerformancePeriod).toBe('function');
      expect(typeof state.setSetupStatsPeriod).toBe('function');
      expect(typeof state.setPortfolioFilterOption).toBe('function');
      expect(typeof state.setPortfolioSortBy).toBe('function');
      expect(typeof state.setOrdersViewMode).toBe('function');
      expect(typeof state.setPortfolioViewMode).toBe('function');
      expect(typeof state.setOrdersTableSort).toBe('function');
      expect(typeof state.setPortfolioTableSort).toBe('function');
      expect(typeof state.setOrdersSortBy).toBe('function');
      expect(typeof state.setEnableShiftAltOrderEntry).toBe('function');
    });

    it('should expose all state properties', () => {
      const state = useUIStore.getState();
      expect(state.activeWalletId).toBeDefined();
      expect(state.ordersFilterStatus).toBeDefined();
      expect(state.performancePeriod).toBeDefined();
      expect(state.setupStatsPeriod).toBeDefined();
      expect(state.portfolioFilterOption).toBeDefined();
      expect(state.portfolioSortBy).toBeDefined();
      expect(state.ordersViewMode).toBeDefined();
      expect(state.portfolioViewMode).toBeDefined();
      expect(state.ordersTableSortKey).toBeDefined();
      expect(state.ordersTableSortDirection).toBeDefined();
      expect(state.portfolioTableSortKey).toBeDefined();
      expect(state.portfolioTableSortDirection).toBeDefined();
      expect(state.ordersSortBy).toBeDefined();
      expect(state.enableShiftAltOrderEntry).toBeDefined();
    });
  });

  describe('portfolioFilterOption', () => {
    it('should initialize with all filter', () => {
      const state = useUIStore.getState();
      expect(state.portfolioFilterOption).toBe('all');
    });

    it.each(['long', 'short', 'profitable', 'losing'] as const)('should update to %s', (value) => {
      useUIStore.getState().setPortfolioFilterOption(value);
      expect(useUIStore.getState().portfolioFilterOption).toBe(value);
    });
  });

  describe('portfolioSortBy', () => {
    it('should initialize with newest', () => {
      const state = useUIStore.getState();
      expect(state.portfolioSortBy).toBe('newest');
    });

    it.each(['pnl-desc', 'size-desc', 'symbol-asc'] as const)('should update to %s', (value) => {
      useUIStore.getState().setPortfolioSortBy(value);
      expect(useUIStore.getState().portfolioSortBy).toBe(value);
    });
  });

  describe('ordersViewMode', () => {
    it('should initialize with table', () => {
      const state = useUIStore.getState();
      expect(state.ordersViewMode).toBe('table');
    });

    it('should update to cards', () => {
      const { setOrdersViewMode } = useUIStore.getState();
      setOrdersViewMode('cards');
      expect(useUIStore.getState().ordersViewMode).toBe('cards');
    });

    it('should update back to table', () => {
      const { setOrdersViewMode } = useUIStore.getState();
      setOrdersViewMode('cards');
      setOrdersViewMode('table');
      expect(useUIStore.getState().ordersViewMode).toBe('table');
    });
  });

  describe('portfolioViewMode', () => {
    it('should initialize with table', () => {
      const state = useUIStore.getState();
      expect(state.portfolioViewMode).toBe('table');
    });

    it('should update to cards', () => {
      const { setPortfolioViewMode } = useUIStore.getState();
      setPortfolioViewMode('cards');
      expect(useUIStore.getState().portfolioViewMode).toBe('cards');
    });
  });

  describe('ordersTableSort', () => {
    it('should initialize with default sort', () => {
      const state = useUIStore.getState();
      expect(state.ordersTableSortKey).toBe('createdAt');
      expect(state.ordersTableSortDirection).toBe('desc');
    });

    it('should update sort key and direction', () => {
      const { setOrdersTableSort } = useUIStore.getState();
      setOrdersTableSort('price', 'asc');
      const state = useUIStore.getState();
      expect(state.ordersTableSortKey).toBe('price');
      expect(state.ordersTableSortDirection).toBe('asc');
    });

    it('should update to quantity sort', () => {
      const { setOrdersTableSort } = useUIStore.getState();
      setOrdersTableSort('quantity', 'desc');
      const state = useUIStore.getState();
      expect(state.ordersTableSortKey).toBe('quantity');
      expect(state.ordersTableSortDirection).toBe('desc');
    });
  });

  describe('portfolioTableSort', () => {
    it('should initialize with default sort', () => {
      const state = useUIStore.getState();
      expect(state.portfolioTableSortKey).toBe('pnl');
      expect(state.portfolioTableSortDirection).toBe('desc');
    });

    it('should update sort key and direction', () => {
      const { setPortfolioTableSort } = useUIStore.getState();
      setPortfolioTableSort('symbol', 'asc');
      const state = useUIStore.getState();
      expect(state.portfolioTableSortKey).toBe('symbol');
      expect(state.portfolioTableSortDirection).toBe('asc');
    });

    it('should update to exposure sort', () => {
      const { setPortfolioTableSort } = useUIStore.getState();
      setPortfolioTableSort('exposure', 'desc');
      const state = useUIStore.getState();
      expect(state.portfolioTableSortKey).toBe('exposure');
      expect(state.portfolioTableSortDirection).toBe('desc');
    });
  });

  describe('ordersSortBy', () => {
    it('should initialize with newest', () => {
      const state = useUIStore.getState();
      expect(state.ordersSortBy).toBe('newest');
    });

    it.each(['oldest', 'symbol-asc', 'quantity-desc', 'pnl-desc', 'price-desc'] as const)('should update to %s', (value) => {
      useUIStore.getState().setOrdersSortBy(value);
      expect(useUIStore.getState().ordersSortBy).toBe(value);
    });
  });

  describe('enableShiftAltOrderEntry', () => {
    it('should initialize with true', () => {
      const state = useUIStore.getState();
      expect(state.enableShiftAltOrderEntry).toBe(true);
    });

    it('should update to true', () => {
      const { setEnableShiftAltOrderEntry } = useUIStore.getState();
      setEnableShiftAltOrderEntry(true);
      expect(useUIStore.getState().enableShiftAltOrderEntry).toBe(true);
    });

    it('should update back to false', () => {
      const { setEnableShiftAltOrderEntry } = useUIStore.getState();
      setEnableShiftAltOrderEntry(true);
      setEnableShiftAltOrderEntry(false);
      expect(useUIStore.getState().enableShiftAltOrderEntry).toBe(false);
    });
  });

  describe('watchersTableSort', () => {
    beforeEach(() => {
      useUIStore.setState({
        watchersTableSortKey: '',
        watchersTableSortDirection: 'asc',
      });
    });

    it('setWatchersTableSort updates both key and direction', () => {
      useUIStore.getState().setWatchersTableSort('symbol', 'desc');
      const state = useUIStore.getState();
      expect(state.watchersTableSortKey).toBe('symbol');
      expect(state.watchersTableSortDirection).toBe('desc');
    });

    it('flips direction when called with same key + opposite direction', () => {
      useUIStore.getState().setWatchersTableSort('symbol', 'asc');
      useUIStore.getState().setWatchersTableSort('symbol', 'desc');
      expect(useUIStore.getState().watchersTableSortDirection).toBe('desc');
    });

    it('switches key independently', () => {
      useUIStore.getState().setWatchersTableSort('symbol', 'desc');
      useUIStore.getState().setWatchersTableSort('interval', 'asc');
      const state = useUIStore.getState();
      expect(state.watchersTableSortKey).toBe('interval');
      expect(state.watchersTableSortDirection).toBe('asc');
    });
  });
});
