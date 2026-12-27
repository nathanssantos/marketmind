import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ColorModeContext, type ColorModeContextValue } from '@renderer/components/ui/color-mode-context';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const { backend, toast, uiState, lastPrices } = vi.hoisted(() => ({
  backend: {
    wallet: {} as Record<string, unknown>,
    orders: [] as Record<string, unknown>[],
    trades: [] as Record<string, unknown>[],
    cancelOrder: vi.fn(),
    closeExecution: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn() },
  uiState: {
    isOrdersDialogOpen: true,
    setOrdersDialogOpen: vi.fn(),
    ordersFilterStatus: 'all',
    ordersSortBy: 'newest',
    ordersViewMode: 'table',
    ordersTableSortKey: 'createdAt',
    ordersTableSortDirection: 'desc',
  } as Record<string, unknown>,
  lastPrices: {} as Record<string, number>,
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
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => toast }));
vi.mock('@renderer/store/uiStore', () => ({
  useUIStore: (selector: (state: Record<string, unknown>) => unknown) => selector(uiState),
}));
vi.mock('@renderer/store/priceStore', () => ({
  usePricesForSymbols: () => ({}),
  usePriceStore: { getState: () => ({ getPrice: (symbol: string) => lastPrices[symbol] ?? null }) },
}));
vi.mock('@renderer/components/BrlValue', () => ({ BrlValue: () => null }));
vi.mock('./StrategyInfoPopover', () => ({ StrategyInfoPopover: () => null }));

import { OrdersDialog } from './OrdersDialog';
import { OrdersList } from './OrdersList';

const DARK_MODE: ColorModeContextValue = { colorMode: 'dark', setColorMode: vi.fn(), toggleColorMode: vi.fn() };
const CANCEL = 'trading.orders.cancel';
const CLOSE = 'trading.orders.close';
const CONFIRM_CLOSE = 'trading.dialogs.chartClose.submit';
const LAST_PRICE = 50500;

const openTrade = (over: Row = {}): Row => ({
  id: 'trade-1', walletId: 'w1', symbol: 'BTCUSDT', side: 'LONG', status: 'open', marketType: 'FUTURES', setupType: null,
  entryPrice: '50000', quantity: '0.01', openedAt: new Date(0), createdAt: new Date(0), ...over,
});

const exchangeOrder = (status: string): Row => ({
  orderId: '9001', walletId: 'w1', symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', status, marketType: 'FUTURES',
  price: '48000', origQty: '0.01', executedQty: status === 'PARTIALLY_FILLED' ? '0.004' : '0', createdAt: new Date(0),
});

const activateWallet = (walletType: string) => {
  backend.wallet = { id: 'w1', currency: 'USDT', walletType, exchange: 'BINANCE', createdAt: new Date(0) };
};

const SCREENS = [
  { screenName: 'the list', view: 'table', Screen: OrdersList },
  { screenName: 'the list', view: 'cards', Screen: OrdersList },
  { screenName: 'the dialog', view: 'table', Screen: OrdersDialog },
  { screenName: 'the dialog', view: 'cards', Screen: OrdersDialog },
];

const confirmButton = () => screen.queryByText(CONFIRM_CLOSE);

describe.each(SCREENS)('the actions of a row in $screenName, $view view', ({ Screen, view }) => {
  const show = (rows: { orders?: Row[]; trades?: Row[] }) => {
    backend.orders = rows.orders ?? [];
    backend.trades = rows.trades ?? [];
    render(
      <ChakraProvider value={defaultSystem}>
        <ColorModeContext.Provider value={DARK_MODE}>
          <Screen />
        </ColorModeContext.Provider>
      </ChakraProvider>,
    );
    if (Screen === OrdersDialog && view === 'cards') {
      fireEvent.click(screen.getByLabelText('trading.viewMode.cards'));
    }
  };

  const openTheMenu = async () => {
    const trigger = screen.getAllByLabelText('Order options')[0]!;
    fireEvent.click(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));
  };

  const chooseInTheMenu = async (action: string) => {
    await openTheMenu();
    fireEvent.click(screen.getByText(action));
  };

  const askToClose = async (trades: Row[]) => {
    show({ trades });
    await openTheMenu();
    expect(screen.queryByText(CANCEL)).toBeNull();
    fireEvent.click(screen.getByText(CLOSE));
    await waitFor(() => expect(confirmButton()).not.toBeNull());
  };

  beforeEach(() => {
    vi.clearAllMocks();
    backend.cancelOrder.mockReset().mockResolvedValue(undefined);
    backend.closeExecution.mockReset().mockResolvedValue(undefined);
    uiState['ordersViewMode'] = view;
    lastPrices['BTCUSDT'] = LAST_PRICE;
    activateWallet('live');
  });

  it.each([
    ['resting', 'NEW'],
    ['partly filled', 'PARTIALLY_FILLED'],
  ])('offers Cancel and no Close for a %s order, and cancels it', async (_kind, status) => {
    show({ orders: [exchangeOrder(status)] });

    await openTheMenu();
    const cancel = screen.getByText(CANCEL);
    expect(screen.queryByText(CLOSE)).toBeNull();
    fireEvent.click(cancel);

    expect(backend.cancelOrder.mock.calls).toEqual([[{ walletId: 'w1', symbol: 'BTCUSDT', orderId: '9001' }]]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('trading.order.cancelSuccess'));
  });

  it('shows the reason of a refused cancel', async () => {
    backend.cancelOrder.mockRejectedValue(new Error('Unknown order sent.'));
    show({ orders: [exchangeOrder('NEW')] });
    await chooseInTheMenu(CANCEL);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('trading.order.cancelFailed', 'Unknown order sent.'));
  });

  it('has no actions for a filled order of the exchange', () => {
    show({ orders: [exchangeOrder('FILLED')] });

    expect(screen.queryByLabelText('Order options')).toBeNull();
  });

  it.each([
    { walletType: 'live', opened: 'by hand', trade: { setupType: null } },
    { walletType: 'live', opened: 'automatically', trade: { setupType: 'pin-inside' } },
    { walletType: 'live', opened: 'by hand on spot', trade: { setupType: null, marketType: 'SPOT' } },
    { walletType: 'paper', opened: 'by hand', trade: { setupType: null } },
    { walletType: 'paper', opened: 'automatically', trade: { setupType: 'pin-inside' } },
  ])('asks, then closes at the last price a $walletType trade opened $opened', async ({ walletType, trade }) => {
    activateWallet(walletType);
    await askToClose([openTrade(trade)]);

    expect(screen.getByText('trading.dialogs.chartClose.description LONG 50000.00 50500.00')).toBeInTheDocument();
    expect(screen.getByText('+1.00%')).toBeInTheDocument();
    expect(backend.closeExecution).not.toHaveBeenCalled();

    fireEvent.click(confirmButton()!);

    expect(backend.closeExecution.mock.calls).toEqual([['trade-1', '50500']]);
    await waitFor(() => expect(confirmButton()).toBeNull());
  });

  it('says how many entries close together on a live wallet', async () => {
    await askToClose([openTrade(), openTrade({ id: 'trade-2' })]);

    expect(screen.getByText('trading.dialogs.chartClose.allEntries 2 BTCUSDT')).toBeInTheDocument();
  });

  it('closes nothing when the confirmation is cancelled', async () => {
    await askToClose([openTrade()]);

    fireEvent.click(screen.getByText('common.cancel'));

    await waitFor(() => expect(confirmButton()).toBeNull());
    expect(backend.closeExecution).not.toHaveBeenCalled();
  });

  it('shows the reason of a refused close', async () => {
    backend.closeExecution.mockRejectedValue(new Error('ReduceOnly Order is rejected.'));
    await askToClose([openTrade()]);
    fireEvent.click(confirmButton()!);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('trading.order.closeFailed', 'ReduceOnly Order is rejected.'));
  });

  it('sends one close for two clicks without a render between them', async () => {
    backend.closeExecution.mockReturnValue(new Promise(() => {}));
    await askToClose([openTrade()]);
    const confirm = confirmButton()!;

    act(() => {
      confirm.click();
      confirm.click();
    });

    expect(backend.closeExecution).toHaveBeenCalledTimes(1);
  });
});
