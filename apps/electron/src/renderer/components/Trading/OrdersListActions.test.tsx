import { ChakraProvider, createSystem, defaultBaseConfig } from '@chakra-ui/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ColorModeContext, type ColorModeContextValue } from '@renderer/components/ui/color-mode-context';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '@marketmind/types';
import type { CloseTradeDialogProps } from './CloseTradeDialog';
import type { OrderCardProps } from './OrderCard';
import { isOpenTrade, restsOnTheExchange } from './orderHelpers';
import type { OrdersTableContentProps } from './OrdersTableContent';

type Row = Record<string, unknown>;

interface RowActionsProps extends Pick<OrderCardProps, 'onCancel' | 'onClose'> {
  view: string;
  order: Order;
}

const RowActions = ({ view, order, onCancel, onClose }: RowActionsProps) => (
  <>
    {restsOnTheExchange(order) && <button type="button" onClick={() => onCancel(order.id!)}>{`${view}: cancel ${order.id}`}</button>}
    {isOpenTrade(order) && <button type="button" onClick={() => onClose(order.id!)}>{`${view}: close ${order.id}`}</button>}
  </>
);

const { backend, uiState } = vi.hoisted(() => ({
  backend: {
    wallet: { id: 'w1', currency: 'USDT', walletType: 'live', marketType: 'FUTURES', exchange: 'BINANCE', createdAt: new Date(0) },
    orders: [] as Record<string, unknown>[],
    trades: [] as Record<string, unknown>[],
    cancelOrder: vi.fn(),
    closeExecution: vi.fn(),
  },
  uiState: {
    isOrdersDialogOpen: true,
    setOrdersDialogOpen: vi.fn(),
    ordersFilterStatus: 'all',
    ordersSortBy: 'newest',
    ordersViewMode: 'table',
  } as Record<string, unknown>,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => [key, ...(vars ? Object.values(vars) : [])].join(' '),
  }),
}));
vi.mock('@renderer/hooks/useBackendTrading', () => ({
  useBackendTrading: () => ({
    orders: backend.orders,
    tradeExecutions: backend.trades,
    cancelOrder: backend.cancelOrder,
    closeExecution: backend.closeExecution,
  }),
}));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    trading: {
      getOrders: { useQuery: () => ({ data: backend.orders, isLoading: false }) },
      getTradeExecutions: { useQuery: () => ({ data: backend.trades, isLoading: false }) },
      getOrdersStats: { useQuery: () => ({ data: undefined }) },
    },
  },
}));
vi.mock('@renderer/hooks/useActiveWallet', () => ({
  useActiveWallet: () => ({ activeWallet: backend.wallet, wallets: [backend.wallet] }),
}));
vi.mock('@renderer/context/GlobalActionsContext', () => ({ useGlobalActionsOptional: () => undefined }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('@renderer/store/uiStore', () => ({
  useUIStore: (selector: (state: Record<string, unknown>) => unknown) => selector(uiState),
}));
vi.mock('@renderer/store/priceStore', () => ({
  usePriceStore: { getState: () => ({ getPrice: () => 50500 }) },
}));
vi.mock('./OrderCard', () => ({
  OrderCard: ({ order, onCancel, onClose }: OrderCardProps) => <RowActions view="cards" order={order} onCancel={onCancel} onClose={onClose} />,
}));
vi.mock('./OrdersTableContent', () => ({
  OrdersTableContent: ({ orders, onCancel, onClose }: OrdersTableContentProps) =>
    orders.map((order) => <RowActions key={order.id} view="table" order={order} onCancel={onCancel} onClose={onClose} />),
}));
vi.mock('./CloseTradeDialog', () => ({
  CloseTradeDialog: ({ request, onConfirm }: CloseTradeDialogProps) =>
    request && <button type="button" onClick={onConfirm}>{`confirm the close of ${request.trade.id}`}</button>,
}));

import { OrdersDialog } from './OrdersDialog';
import { OrdersList } from './OrdersList';

const DARK_MODE: ColorModeContextValue = { colorMode: 'dark', setColorMode: vi.fn(), toggleColorMode: vi.fn() };
const SYSTEM_WITHOUT_THEME = createSystem(defaultBaseConfig);

const openTrade = (setupType: string | null): Row => ({
  id: 'trade-1', walletId: 'w1', symbol: 'BTCUSDT', side: 'LONG', status: 'open', marketType: 'FUTURES', setupType,
  entryPrice: '50000', quantity: '0.01', openedAt: new Date(0), createdAt: new Date(0),
});

const exchangeOrder = (orderId: string, status: string): Row => ({
  orderId, walletId: 'w1', symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', status, marketType: 'FUTURES',
  price: '48000', origQty: '0.01', executedQty: '0', createdAt: new Date(0),
});

const BY_HAND = null;
const BY_A_STRATEGY = 'pin-inside';

const SCREENS = [
  { screenName: 'the list', view: 'table', Screen: OrdersList, setupType: BY_HAND },
  { screenName: 'the list', view: 'cards', Screen: OrdersList, setupType: BY_A_STRATEGY },
  { screenName: 'the dialog', view: 'table', Screen: OrdersDialog, setupType: BY_HAND },
  { screenName: 'the dialog', view: 'cards', Screen: OrdersDialog, setupType: BY_A_STRATEGY },
];

describe.each(SCREENS)('the actions of a row in $screenName, $view view', ({ Screen, view, setupType }) => {
  const show = (rows: { orders?: Row[]; trades?: Row[] }) => {
    backend.orders = rows.orders ?? [];
    backend.trades = rows.trades ?? [];
    render(
      <ChakraProvider value={SYSTEM_WITHOUT_THEME}>
        <ColorModeContext.Provider value={DARK_MODE}>
          <Screen />
        </ColorModeContext.Provider>
      </ChakraProvider>,
    );
    if (Screen === OrdersDialog && view === 'cards') {
      fireEvent.click(screen.getByLabelText('trading.viewMode.cards'));
    }
  };

  const actionsOffered = () => screen.queryAllByText(/: (cancel|close) /).map((action) => action.textContent);

  beforeEach(() => {
    vi.clearAllMocks();
    backend.cancelOrder.mockResolvedValue({ status: 'CANCELED' });
    backend.wallet.marketType = 'FUTURES';
    backend.closeExecution.mockResolvedValue(undefined);
    uiState['ordersViewMode'] = view;
  });

  it.each(['FUTURES', 'SPOT'])('sends the cancel of a resting order of a %s wallet, and offers nothing for a filled one', (marketType) => {
    backend.wallet.marketType = marketType;
    show({ orders: [{ ...exchangeOrder('9001', 'NEW'), marketType }, { ...exchangeOrder('9002', 'FILLED'), marketType }] });
    expect(actionsOffered()).toEqual([`${view}: cancel 9001`]);

    fireEvent.click(screen.getByText(`${view}: cancel 9001`));

    expect(backend.cancelOrder.mock.calls).toEqual([[{ walletId: 'w1', symbol: 'BTCUSDT', orderId: '9001', marketType }]]);
  });

  it('asks before it sends the close of an open trade', () => {
    show({ trades: [openTrade(setupType)] });
    expect(actionsOffered()).toEqual([`${view}: close trade-1`]);

    fireEvent.click(screen.getByText(`${view}: close trade-1`));
    const confirm = screen.getByText('confirm the close of trade-1');
    expect(backend.closeExecution).not.toHaveBeenCalled();
    fireEvent.click(confirm);

    expect(backend.closeExecution.mock.calls).toEqual([['trade-1', '50500']]);
  });
});
