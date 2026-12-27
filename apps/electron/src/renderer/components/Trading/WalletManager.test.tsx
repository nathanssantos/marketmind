import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { TRPCClientError } from '@trpc/client';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastShelf } from '@renderer/components/Toast/ToastShelf';
import { ColorModeProvider } from '@renderer/components/ui/color-mode';
import { toaster } from '@renderer/utils/toaster';

const { useBackendWalletMock, useBackendAnalyticsMock, useUIStoreMock } = vi.hoisted(() => ({
  useBackendWalletMock: vi.fn(),
  useBackendAnalyticsMock: vi.fn(),
  useUIStoreMock: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));

vi.mock('@renderer/hooks/useBackendWallet', () => ({
  useBackendWallet: useBackendWalletMock,
}));

vi.mock('@renderer/hooks/useBackendAnalytics', () => ({
  useBackendAnalytics: useBackendAnalyticsMock,
}));

vi.mock('../../store/uiStore', () => ({
  useUIStore: useUIStoreMock,
}));

vi.mock('./CreateWalletDialog', () => ({
  CreateWalletDialog: () => null,
}));

vi.mock('@renderer/components/BrlValue', () => ({
  BrlValue: () => null,
}));

import { WalletManager } from './WalletManager';

const LIVE_WALLET = {
  id: 'wallet-1',
  name: 'Main live',
  walletType: 'live',
  currentBalance: '1500',
  initialBalance: '1000',
  totalDeposits: '0',
  totalWithdrawals: '0',
  currency: 'USDT',
  createdAt: '2026-12-01T00:00:00.000Z',
};

const BACKEND_REFUSAL_TEXT = 'This wallet has open positions or pending orders. Close the positions and cancel the orders before deleting it.';

const refusedBecauseStillTrading = (): TRPCClientError<never> =>
  TRPCClientError.from({
    error: { message: BACKEND_REFUSAL_TEXT, code: -32012, data: { code: 'PRECONDITION_FAILED', httpStatus: 412 } },
  });

const walletHook = (overrides: Record<string, unknown> = {}) => ({
  wallets: [LIVE_WALLET],
  isLoading: false,
  deleteWallet: vi.fn().mockResolvedValue({ success: true }),
  createPaperWallet: vi.fn(),
  createWallet: vi.fn(),
  syncBalance: vi.fn(),
  syncTransfers: vi.fn(),
  fullResyncIncome: vi.fn(),
  runFullAudit: vi.fn(),
  isDeleting: false,
  isCreatingPaper: false,
  isCreating: false,
  isSyncing: false,
  isResyncingIncome: false,
  isRunningAudit: false,
  ...overrides,
});

const renderWalletScreen = (overrides: Record<string, unknown> = {}) => {
  const hook = walletHook(overrides);
  useBackendWalletMock.mockReturnValue(hook);
  render(
    <ChakraProvider value={defaultSystem}>
      <ColorModeProvider>
        <WalletManager />
        <ToastShelf />
      </ColorModeProvider>
    </ChakraProvider>,
  );
  return hook;
};

const chooseDeleteInTheWalletMenu = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'Wallet options' }));
  await user.click(await screen.findByRole('menuitem', { name: 'trading.wallets.delete' }));
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
};

const deletionDialog = async (): Promise<HTMLElement> => screen.findByRole('dialog', { name: /Main live/ });

describe('WalletManager', () => {
  it('renders the empty-state when there are no wallets', () => {
    useBackendWalletMock.mockReturnValue({
      wallets: [],
      isLoading: false,
      deleteWallet: vi.fn(),
      createPaperWallet: vi.fn(),
      createWallet: vi.fn(),
      syncBalance: vi.fn(),
      syncTransfers: vi.fn(),
      isDeleting: false,
      isCreatingPaper: false,
      isCreating: false,
      isSyncing: false,
    });
    useBackendAnalyticsMock.mockReturnValue({ performance: undefined });
    useUIStoreMock.mockReturnValue(undefined);

    render(
      <ChakraProvider value={defaultSystem}>
        <WalletManager />
      </ChakraProvider>,
    );
    expect(screen.getByText('trading.wallets.emptyReal')).toBeDefined();
  });

  it('shows loading state when isLoading is true', () => {
    useBackendWalletMock.mockReturnValue({
      wallets: [],
      isLoading: true,
      deleteWallet: vi.fn(),
      createPaperWallet: vi.fn(),
      createWallet: vi.fn(),
      syncBalance: vi.fn(),
      syncTransfers: vi.fn(),
      isDeleting: false,
      isCreatingPaper: false,
      isCreating: false,
      isSyncing: false,
    });

    const { container } = render(
      <ChakraProvider value={defaultSystem}>
        <WalletManager />
      </ChakraProvider>,
    );
    expect(container.querySelector('.chakra-spinner')).toBeDefined();
  });

  describe('deleting a wallet', () => {
    beforeEach(() => {
      useBackendAnalyticsMock.mockReturnValue({ performance: undefined });
      useUIStoreMock.mockReturnValue(undefined);
    });

    afterEach(() => {
      toaster.remove();
    });

    it('asks for confirmation, naming the wallet, instead of deleting at once', async () => {
      const user = userEvent.setup({ delay: null });
      const { deleteWallet } = renderWalletScreen();

      await chooseDeleteInTheWalletMenu(user);

      const dialog = await deletionDialog();
      expect(within(dialog).getByText('trading.dialogs.deleteWallet.description')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'trading.wallets.delete' })).toBeEnabled();
      expect(within(dialog).getByRole('button', { name: 'common.cancel' })).toBeEnabled();
      expect(deleteWallet).not.toHaveBeenCalled();
    });

    it('deletes the wallet once, by its id, when the deletion is confirmed', async () => {
      const user = userEvent.setup({ delay: null });
      const { deleteWallet } = renderWalletScreen();
      await chooseDeleteInTheWalletMenu(user);

      await user.click(within(await deletionDialog()).getByRole('button', { name: 'trading.wallets.delete' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(deleteWallet).toHaveBeenCalledTimes(1);
      expect(deleteWallet).toHaveBeenCalledWith('wallet-1');
    });

    it('deletes once when the confirmation is clicked twice before the deletion settles', async () => {
      const user = userEvent.setup({ delay: null });
      const { deleteWallet } = renderWalletScreen({ deleteWallet: vi.fn(() => new Promise(() => undefined)) });
      await chooseDeleteInTheWalletMenu(user);
      const confirm = within(await deletionDialog()).getByRole('button', { name: 'trading.wallets.delete' });

      fireEvent.click(confirm);
      fireEvent.click(confirm);

      expect(deleteWallet).toHaveBeenCalledTimes(1);
    });

    it('does not delete when the confirmation is cancelled', async () => {
      const user = userEvent.setup({ delay: null });
      const { deleteWallet } = renderWalletScreen();
      await chooseDeleteInTheWalletMenu(user);

      await user.click(within(await deletionDialog()).getByRole('button', { name: 'common.cancel' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(deleteWallet).not.toHaveBeenCalled();
    });

    it('does not delete when the confirmation is dismissed with Escape', async () => {
      const user = userEvent.setup({ delay: null });
      const { deleteWallet } = renderWalletScreen();
      await chooseDeleteInTheWalletMenu(user);
      await deletionDialog();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(deleteWallet).not.toHaveBeenCalled();
    });

    it('says in our own words why a wallet that still trades was not deleted, and keeps it listed', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({ deleteWallet: vi.fn().mockRejectedValue(refusedBecauseStillTrading()) });
      await chooseDeleteInTheWalletMenu(user);

      await user.click(within(await deletionDialog()).getByRole('button', { name: 'trading.wallets.delete' }));

      expect(await screen.findByText('trading.wallets.deleteRefusedTitle')).toBeInTheDocument();
      expect(screen.getByText('trading.wallets.deleteRefusedDescription')).toBeInTheDocument();
      expect(screen.queryByText(BACKEND_REFUSAL_TEXT)).not.toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByText('Main live')).toBeInTheDocument();
    });
  });
});
