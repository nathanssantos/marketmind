import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import { ColorModeContext, type ColorModeContextValue } from '@renderer/components/ui/color-mode-context';
import { render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';

const { cancelOrder, closeExecution, orders, trades, wallet, uiState } = vi.hoisted(() => {
  const entry = { walletId: 'w1', symbol: 'BTCUSDT', marketType: 'FUTURES', createdAt: new Date(0) };
  const restingOrder = (orderId: string, time: number) => ({
    ...entry, orderId, side: 'BUY', type: 'LIMIT', status: 'NEW', price: '48000', origQty: '0.01', executedQty: '0', time, updateTime: time,
  });
  const openTrade = (id: string, time: number) => ({
    ...entry, id, side: 'LONG', status: 'open', setupType: null, entryPrice: '50000', quantity: '0.01', openedAt: new Date(time),
  });
  return {
    cancelOrder: vi.fn(),
    closeExecution: vi.fn(),
    wallet: { id: 'w1', currency: 'USDT', walletType: 'live', exchange: 'BINANCE', marketType: 'FUTURES', createdAt: new Date(0) },
    orders: [restingOrder('9001', 4000), restingOrder('9002', 3000)],
    trades: [openTrade('trade-1', 2000), openTrade('trade-2', 1000)],
    uiState: {
      isOrdersDialogOpen: true, setOrdersDialogOpen: vi.fn(), ordersTableSortKey: 'filledAt', ordersTableSortDirection: 'desc',
      ordersFilterStatus: 'all', ordersSortBy: 'newest', ordersViewMode: 'table',
    },
  };
});

vi.mock('@renderer/hooks/useBackendTrading', () => ({
  useBackendTrading: () => ({ orders, tradeExecutions: trades, cancelOrder, closeExecution }),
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
  useUIStore: (selector: (state: Record<string, unknown>) => unknown) => selector(uiState),
}));
vi.mock('@renderer/components/BrlValue', () => ({ BrlValue: () => null }));
vi.mock('./StrategyInfoPopover', () => ({ StrategyInfoPopover: () => null }));

import { OrdersDialog } from './OrdersDialog';
import { OrdersList } from './OrdersList';

const DARK_MODE: ColorModeContextValue = { colorMode: 'dark', setColorMode: vi.fn(), toggleColorMode: vi.fn() };
const WINDOW = { width: 1440, height: 900 };
const LIST_PANEL = { position: 'fixed', left: 720, top: 640, width: 720, height: 240, overflow: 'auto' } as const;
const LARGEST_GAP_PX = 16;
const ROWS = { secondOrder: 1, secondTrade: 3 };
const CONFIRM_CLOSE = 'trading.dialogs.chartClose.submit';

const showTheListAndTheDialog = async (view: 'table' | 'cards'): Promise<HTMLElement> => {
  uiState.ordersViewMode = view;
  render(
    <ChakraProvider value={system}>
      <ColorModeContext.Provider value={DARK_MODE}>
        <div style={LIST_PANEL}><OrdersList /></div>
        <OrdersDialog />
      </ColorModeContext.Provider>
    </ChakraProvider>,
  );
  const dialog = await screen.findByRole('dialog');
  await userEvent.click(within(dialog).getByRole('button', { name: `trading.viewMode.${view}` }));
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Order options', hidden: true })).toHaveLength(8));
  return dialog;
};

const openTheMenuOfRow = async (dialog: HTMLElement, row: number, item: string) => {
  const button = within(dialog).getAllByRole('button', { name: 'Order options' })[row]!;
  await userEvent.click(button);
  await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'true'));
  const menuItem = await screen.findByRole('menuitem', { name: item });
  return { button, menuItem, menu: menuItem.closest('[role="menu"]')! };
};

const expectBesideItsButtonAndInTheWindow = async (button: HTMLElement, menu: Element): Promise<void> => {
  await waitFor(() => {
    const anchor = button.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const verticalGap = Math.max(box.top - anchor.bottom, anchor.top - box.bottom);
    expect(verticalGap).toBeGreaterThanOrEqual(0);
    expect(verticalGap).toBeLessThanOrEqual(LARGEST_GAP_PX);
    expect(Math.abs(box.right - anchor.right)).toBeLessThanOrEqual(LARGEST_GAP_PX);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  });
};

const expectToBePaintedOnTop = (element: HTMLElement): void => {
  const box = element.getBoundingClientRect();
  const painted = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  expect(element.contains(painted)).toBe(true);
};

describe.each(['table', 'cards'] as const)('a row menu of the orders dialog over the orders list, both in %s', (view) => {
  beforeEach(async () => {
    vi.clearAllMocks();
    cancelOrder.mockResolvedValue({ status: 'CANCELED' });
    closeExecution.mockResolvedValue(undefined);
    await page.viewport(WINDOW.width, WINDOW.height);
  });

  it('opens beside its own button and cancels the order of that row', async () => {
    const dialog = await showTheListAndTheDialog(view);
    const { button, menu, menuItem } = await openTheMenuOfRow(dialog, ROWS.secondOrder, 'trading.orders.cancel');

    await expectBesideItsButtonAndInTheWindow(button, menu);
    expectToBePaintedOnTop(menuItem);
    await userEvent.click(menuItem);

    await waitFor(() => expect(cancelOrder).toHaveBeenCalledTimes(1));
    expect(cancelOrder.mock.calls[0]![0]).toMatchObject({ orderId: '9002' });
  });

  it('opens beside its own button and closes the trade of that row', async () => {
    const dialog = await showTheListAndTheDialog(view);
    const { button, menu, menuItem } = await openTheMenuOfRow(dialog, ROWS.secondTrade, 'trading.orders.close');

    await expectBesideItsButtonAndInTheWindow(button, menu);
    expectToBePaintedOnTop(menuItem);
    await userEvent.click(menuItem);
    await userEvent.click(await screen.findByRole('button', { name: CONFIRM_CLOSE }));

    await waitFor(() => expect(closeExecution).toHaveBeenCalledTimes(1));
    expect(closeExecution.mock.calls[0]![0]).toBe('trade-2');
  });
});
