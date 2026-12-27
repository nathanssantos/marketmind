import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

const {
  useBackendTradingMock,
  useActiveWalletMock,
  useGlobalActionsOptionalMock,
  useToastMock,
  useUIStoreMock,
  trpcMock,
} = vi.hoisted(() => ({
  useBackendTradingMock: vi.fn(),
  useActiveWalletMock: vi.fn(),
  useGlobalActionsOptionalMock: vi.fn(),
  useToastMock: vi.fn(),
  useUIStoreMock: vi.fn(),
  trpcMock: { trading: { getOrdersStats: { useQuery: vi.fn() } } },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars ? `${key} ${Object.values(vars).join(' ')}` : key),
  }),
}));

vi.mock('@renderer/hooks/useBackendTrading', () => ({
  useBackendTrading: useBackendTradingMock,
}));

vi.mock('@renderer/hooks/useActiveWallet', () => ({
  useActiveWallet: useActiveWalletMock,
}));

vi.mock('@renderer/context/GlobalActionsContext', () => ({
  useGlobalActionsOptional: useGlobalActionsOptionalMock,
}));

vi.mock('@renderer/hooks/useToast', () => ({
  useToast: useToastMock,
}));

vi.mock('@renderer/store/uiStore', () => ({
  useUIStore: useUIStoreMock,
}));

vi.mock('@renderer/utils/trpc', () => ({
  trpc: trpcMock,
}));

vi.mock('@renderer/utils/canvas/perfMonitor', () => ({
  perfMonitor: { isEnabled: () => false, recordComponentRender: () => {} },
}));

// Heavy children — neutralize so we don't pull in their hooks.
vi.mock('./OrderCard', () => ({
  OrderCard: ({ order, onClose }: { order: { id: string; entryFee?: string }; onClose: (id: string, price: number) => void }) => (
    <>
      <button type="button" onClick={() => onClose(order.id, 50500)}>{`close ${order.id}`}</button>
      <span data-testid={`entry fee of ${order.id}`}>{order.entryFee ?? 'no fee'}</span>
    </>
  ),
}));

vi.mock('./OrdersTableContent', () => ({
  OrdersTableContent: () => null,
}));

import { OrdersList } from './OrdersList';

const baseUIState = {
  filterStatus: 'all',
  setFilterStatus: vi.fn(),
  sortBy: 'createdAt',
  setSortBy: vi.fn(),
  viewMode: 'cards',
  setViewMode: vi.fn(),
  setOrdersDialogOpen: vi.fn(),
};

const baseBackendTrading = {
  orders: [],
  tradeExecutions: [],
  cancelOrder: vi.fn(),
  closeExecution: vi.fn(),
  cancelExecution: vi.fn(),
};

const renderOrdersList = () =>
  render(
    <ChakraProvider value={defaultSystem}>
      <OrdersList />
    </ChakraProvider>,
  );

describe('OrdersList', () => {
  beforeEach(() => {
    useToastMock.mockReturnValue({ success: vi.fn(), error: vi.fn() });
    useGlobalActionsOptionalMock.mockReturnValue(undefined);
    useUIStoreMock.mockImplementation((selector?: (s: typeof baseUIState) => unknown) =>
      selector ? selector(baseUIState) : baseUIState,
    );
    trpcMock.trading.getOrdersStats.useQuery.mockReturnValue({ data: { ordersCount: 0, executionsCount: 0 } });
  });

  it('renders the no-wallet warning when there is no active wallet', () => {
    useActiveWalletMock.mockReturnValue({ activeWallet: undefined, wallets: [] });
    useBackendTradingMock.mockReturnValue(baseBackendTrading);

    renderOrdersList();
    expect(screen.getByText('trading.orders.noWallet')).toBeDefined();
  });

  it('renders the empty-state when wallet exists and orders/executions are empty', () => {
    useActiveWalletMock.mockReturnValue({
      activeWallet: { id: 'w1', currency: 'USDT' },
      wallets: [{ id: 'w1', currency: 'USDT' }],
    });
    useBackendTradingMock.mockReturnValue(baseBackendTrading);

    renderOrdersList();
    expect(screen.getByText('trading.orders.empty')).toBeDefined();
  });

  describe('closing an entry', () => {
    const entry = (id: string, side: 'LONG' | 'SHORT' = 'LONG') => ({
      id, side, walletId: 'w1', symbol: 'BTCUSDT', status: 'open', marketType: 'FUTURES', setupType: 'pin-inside',
      entryPrice: '50000', quantity: '0.01', openedAt: new Date(0), createdAt: new Date(0),
    });

    const renderWith = (walletType: string, tradeExecutions: ReturnType<typeof entry>[]) => {
      const closeExecution = vi.fn().mockResolvedValue(undefined);
      const wallet = { id: 'w1', currency: 'USDT', walletType, exchange: 'BINANCE', createdAt: new Date(0) };
      useUIStoreMock.mockImplementation((selector: (s: Record<string, unknown>) => unknown) =>
        selector({ ...baseUIState, ordersFilterStatus: 'all', ordersSortBy: 'newest', ordersViewMode: 'cards' }));
      useActiveWalletMock.mockReturnValue({ activeWallet: wallet, wallets: [wallet] });
      useBackendTradingMock.mockReturnValue({ ...baseBackendTrading, tradeExecutions, closeExecution });
      renderOrdersList();
      return { closeExecution, user: userEvent.setup() };
    };

    it('asks first and says how many entries will close when the side has several on a live wallet', async () => {
      const { closeExecution, user } = renderWith('live', [entry('a'), entry('b'), entry('c', 'SHORT')]);

      await user.click(screen.getByText('close a'));

      expect(screen.getByText('trading.dialogs.chartClose.allEntries 2 BTCUSDT')).toBeInTheDocument();
      expect(closeExecution).not.toHaveBeenCalled();

      await user.click(screen.getByText('trading.dialogs.chartClose.submit'));

      expect(closeExecution.mock.calls).toEqual([['a', '50500']]);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('closes nothing when the confirmation is cancelled', async () => {
      const { closeExecution, user } = renderWith('live', [entry('a'), entry('b')]);

      await user.click(screen.getByText('close a'));
      await user.click(screen.getByText('common.cancel'));

      expect(closeExecution).not.toHaveBeenCalled();
    });

    it.each([
      ['the side has a single entry', 'live', [entry('a'), entry('c', 'SHORT')]],
      ['the wallet is paper', 'paper', [entry('a'), entry('b')]],
    ])('closes without asking when %s', async (_name, walletType, entries) => {
      const { closeExecution, user } = renderWith(walletType, entries);

      await user.click(screen.getByText('close a'));

      expect(closeExecution.mock.calls).toEqual([['a', '50500']]);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  describe('the entry fee given to the card', () => {
    it.each([
      ['is left out when it was paid in another asset', { entryFee: '0.0004', commissionAsset: 'BNB' }, 'no fee'],
      ['is left out of a pending entry when it was paid in another asset', { status: 'pending', entryFee: '0.0004', commissionAsset: 'BNB' }, 'no fee'],
      ['is the amount paid in the quote asset', { entryFee: '0.25', commissionAsset: 'USDT' }, '0.25'],
      ['is the amount paid so far by a pending entry filled in part', { status: 'pending', entryFee: '0.25', commissionAsset: 'USDT' }, '0.25'],
      ['is the stored amount of an old row without an asset', { entryFee: '0.25', commissionAsset: null }, '0.25'],
      ['is absent when the row has none', { entryFee: null, commissionAsset: null }, 'no fee'],
    ])('%s', (_case, columns, shown) => {
      const wallet = { id: 'w1', currency: 'USDT', walletType: 'live', exchange: 'BINANCE', createdAt: new Date(0) };
      useUIStoreMock.mockImplementation((selector: (s: Record<string, unknown>) => unknown) =>
        selector({ ...baseUIState, ordersFilterStatus: 'all', ordersSortBy: 'newest', ordersViewMode: 'cards' }));
      useActiveWalletMock.mockReturnValue({ activeWallet: wallet, wallets: [wallet] });
      useBackendTradingMock.mockReturnValue({
        ...baseBackendTrading,
        tradeExecutions: [{
          id: 'a', side: 'LONG', walletId: 'w1', symbol: 'BTCUSDT', status: 'open', marketType: 'FUTURES', setupType: 'pin-inside',
          entryPrice: '50000', quantity: '0.01', openedAt: new Date(0), createdAt: new Date(0), ...columns,
        }],
      });

      renderOrdersList();

      expect(screen.getByTestId('entry fee of a')).toHaveTextContent(shown);
    });
  });
});
