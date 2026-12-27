import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import { ColorModeContext, type ColorModeContextValue } from '@renderer/components/ui/color-mode-context';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';

const { closeExecution, setOrdersDialogOpen, orders, trades, wallet } = vi.hoisted(() => ({
  closeExecution: vi.fn(),
  setOrdersDialogOpen: vi.fn(),
  wallet: { id: 'w1', currency: 'USDT', walletType: 'live', exchange: 'BINANCE', createdAt: new Date(0) },
  orders: [],
  trades: [{
    id: 'trade-1', walletId: 'w1', symbol: 'BTCUSDT', side: 'LONG', status: 'open', marketType: 'FUTURES', setupType: null,
    entryPrice: '50000', quantity: '0.01', openedAt: new Date(0), createdAt: new Date(0),
  }],
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/hooks/useBackendTrading', () => ({
  useBackendTrading: () => ({ orders, tradeExecutions: trades, cancelOrder: vi.fn(), closeExecution }),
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
  useUIStore: (selector: (state: Record<string, unknown>) => unknown) => selector({
    isOrdersDialogOpen: true, setOrdersDialogOpen, ordersTableSortKey: 'createdAt', ordersTableSortDirection: 'desc',
  }),
}));
vi.mock('@renderer/components/BrlValue', () => ({ BrlValue: () => null }));
vi.mock('./StrategyInfoPopover', () => ({ StrategyInfoPopover: () => null }));

import { OrdersDialog } from './OrdersDialog';

const DARK_MODE: ColorModeContextValue = { colorMode: 'dark', setColorMode: vi.fn(), toggleColorMode: vi.fn() };
const CONFIRM_CLOSE = 'trading.dialogs.chartClose.submit';
const confirmButton = () => screen.queryByRole('button', { name: CONFIRM_CLOSE });

const openTheMenu = async () => {
  render(
    <ChakraProvider value={system}>
      <ColorModeContext.Provider value={DARK_MODE}>
        <OrdersDialog />
      </ColorModeContext.Provider>
    </ChakraProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Order options' }));
  return screen.findByRole('menuitem', { name: 'trading.orders.close', hidden: true });
};

const askToCloseWithThePointer = async () => {
  await userEvent.click(await openTheMenu());
  await waitFor(() => expect(confirmButton()).not.toBeNull());
  await waitFor(() => expect(confirmButton()!.closest('[role="dialog"]')!.contains(document.activeElement)).toBe(true));
};

describe('the close confirmation over the orders dialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    closeExecution.mockResolvedValue(undefined);
  });

  it('closes the trade with Enter and leaves the orders dialog open', async () => {
    await askToCloseWithThePointer();
    await userEvent.keyboard('{Enter}');

    await waitFor(() => expect(confirmButton()).toBeNull());
    expect(closeExecution).toHaveBeenCalledTimes(1);
    expect(setOrdersDialogOpen).not.toHaveBeenCalled();
  });

  it('closes only itself with Escape', async () => {
    await askToCloseWithThePointer();
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(confirmButton()).toBeNull());
    expect(closeExecution).not.toHaveBeenCalled();
    expect(setOrdersDialogOpen).not.toHaveBeenCalled();
  });

  it('closes the trade with the pointer and leaves the orders dialog open', async () => {
    await askToCloseWithThePointer();
    await userEvent.click(confirmButton()!);

    await waitFor(() => expect(confirmButton()).toBeNull());
    expect(closeExecution).toHaveBeenCalledTimes(1);
    expect(setOrdersDialogOpen).not.toHaveBeenCalled();
  });

  it('still asks when Close is chosen in the menu with Enter', async () => {
    const closeItem = await openTheMenu();
    await waitFor(async () => {
      await userEvent.keyboard('{ArrowDown}');
      expect(closeItem.hasAttribute('data-highlighted')).toBe(true);
    });
    await userEvent.keyboard('{Enter}');

    await waitFor(() => expect(confirmButton()).not.toBeNull());
    expect(closeExecution).not.toHaveBeenCalled();
  });
});
