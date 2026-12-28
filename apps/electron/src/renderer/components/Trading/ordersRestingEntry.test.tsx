import { render } from '@testing-library/react';
import type { Order } from '@marketmind/types';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { shownRows, wallet, orders, trades } = vi.hoisted(() => ({
  shownRows: vi.fn(),
  wallet: { id: 'w1', currency: 'USDT', walletType: 'live', exchange: 'BINANCE', createdAt: new Date(0) },
  orders: [{
    orderId: '9001', walletId: 'w1', symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', status: 'NEW', marketType: 'FUTURES',
    price: '48000', origQty: '0.01', executedQty: '0', createdAt: new Date(0),
  }],
  trades: [{
    id: 'trade-1', walletId: 'w1', symbol: 'BTCUSDT', side: 'LONG', status: 'pending', marketType: 'FUTURES', setupType: null,
    entryPrice: '48000', quantity: '0.01', entryOrderId: '9001', entryOrderType: 'LIMIT', stopLoss: '47000', openedAt: new Date(0), createdAt: new Date(0),
  }],
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@chakra-ui/react', async (importOriginal) => {
  const Plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return { ...await importOriginal<typeof import('@chakra-ui/react')>(), Box: Plain, Flex: Plain, Group: Plain, Stack: Plain, Text: Plain };
});
vi.mock('@chakra-ui/react/field', () => ({ Field: { Root: ({ children }: { children?: ReactNode }) => <div>{children}</div> } }));
vi.mock('@renderer/components/ui', () => {
  const Nothing = () => null;
  return {
    Button: Nothing, Callout: Nothing, EmptyState: Nothing, IconButton: Nothing, Input: Nothing, LoadingSpinner: Nothing, Select: Nothing,
    DialogShell: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  };
});
vi.mock('@renderer/hooks/useBackendTrading', () => ({
  useBackendTrading: () => ({ orders, tradeExecutions: trades, cancelOrder: vi.fn(), closeExecution: vi.fn() }),
}));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    trading: {
      getOrders: { useQuery: () => ({ data: orders, isLoading: false }) },
      getTradeExecutions: { useQuery: () => ({ data: trades, isLoading: false }) },
      getOrdersStats: { useQuery: () => ({ data: undefined }) },
    },
  },
}));
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: wallet, wallets: [wallet] }) }));
vi.mock('@renderer/context/GlobalActionsContext', () => ({ useGlobalActionsOptional: () => undefined }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('@renderer/store/uiStore', () => ({
  useUIStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ isOrdersDialogOpen: true, ordersFilterStatus: 'all', ordersSortBy: 'newest', ordersViewMode: 'table' }),
}));
vi.mock('./CloseTradeDialog', () => ({ CloseTradeDialog: () => null }));
vi.mock('./OrderCard', () => ({ OrderCard: () => null }));
vi.mock('./OrdersTableContent', () => ({
  OrdersTableContent: ({ orders }: { orders: Order[] }) => {
    shownRows(orders);
    return null;
  },
}));

import { OrdersDialog } from './OrdersDialog';
import { OrdersList } from './OrdersList';

describe.each([
  { screenName: 'the list', Screen: OrdersList },
  { screenName: 'the dialog', Screen: OrdersDialog },
])('a resting LIMIT entry in $screenName', ({ Screen }) => {
  beforeEach(() => shownRows.mockClear());

  it('is one row, waiting, with the stop of its trade', () => {
    render(<Screen />);

    expect(shownRows).toHaveBeenLastCalledWith([expect.objectContaining({ orderId: '9001', status: 'NEW', stopLoss: 47000 })]);
  });
});
