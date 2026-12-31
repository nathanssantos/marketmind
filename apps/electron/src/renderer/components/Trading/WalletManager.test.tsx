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

vi.mock('@renderer/hooks/useSpotHoldingsValue', () => ({
  useSpotHoldingsValue: () => 500,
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

const refusedBecauseOfTheKey = (): TRPCClientError<never> =>
  TRPCClientError.from({
    error: { message: 'Binance refused the API key', code: -32012, data: { code: 'PRECONDITION_FAILED', httpStatus: 412, refusal: 'EXCHANGE_KEY_REFUSED' } },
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

const chooseInTheWalletMenu = async (user: ReturnType<typeof userEvent.setup>, item: string): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'trading.wallets.options' }));
  const menu = await screen.findByRole('menu');
  await user.click(within(menu).getByRole('menuitem', { name: item }));
  await waitFor(() => expect(menu).not.toBeVisible());
};

const chooseDeleteInTheWalletMenu = async (user: ReturnType<typeof userEvent.setup>): Promise<void> =>
  chooseInTheWalletMenu(user, 'trading.wallets.delete');

const deletionDialog = async (): Promise<HTMLElement> => screen.findByRole('dialog', { name: /Main live/ });

const SYNC_REASON = 'Failed to sync balance from Binance live: Invalid API-key, IP, or permissions for action.';
const BACKFILL_REASON = 'Failed to backfill income: Invalid API-key, IP, or permissions for action.';
const AUDIT_REASON = 'Full audit failed: Invalid API-key, IP, or permissions for action.';
const DELETION_REASON = 'Failed query: delete from "orders" where "orders"."wallet_id" = $1';

const failedOnTheServer = (message: string): TRPCClientError<never> =>
  TRPCClientError.from({
    error: { message, code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } },
  });

const pendingUntilSettled = () => {
  let settle: () => void = () => undefined;
  const promise = new Promise<Record<string, never>>((resolve) => {
    settle = () => resolve({});
  });
  return { promise, settle };
};

const shownToasts = (): HTMLElement[] =>
  Array.from(screen.queryByRole('region', { name: /notifications/i })?.children ?? []).filter(
    (toast): toast is HTMLElement => toast instanceof HTMLElement,
  );

const theOnlyToast = async (title: string): Promise<ReturnType<typeof within>> => {
  await screen.findByText(title);
  const toasts = shownToasts();
  expect(toasts).toHaveLength(1);
  const toast = within(toasts[0] as HTMLElement);
  expect(toast.getByText(title)).toBeInTheDocument();
  return toast;
};

const prepareWalletScreen = (): void => {
  beforeEach(() => {
    useBackendAnalyticsMock.mockReturnValue({ performance: undefined });
    useUIStoreMock.mockReturnValue(undefined);
  });

  afterEach(() => {
    toaster.remove();
  });
};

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
    prepareWalletScreen();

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

      const dialog = await deletionDialog();

      await user.click(within(dialog).getByRole('button', { name: 'trading.wallets.delete' }));

      await waitFor(() => expect(dialog).not.toBeVisible());
      expect(deleteWallet).toHaveBeenCalledTimes(1);
      expect(deleteWallet).toHaveBeenCalledWith({ id: 'wallet-1', leaveExchangePositionsOpen: false });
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

      const dialog = await deletionDialog();

      await user.click(within(dialog).getByRole('button', { name: 'common.cancel' }));

      await waitFor(() => expect(dialog).not.toBeVisible());
      expect(deleteWallet).not.toHaveBeenCalled();
    });

    it('does not delete when the confirmation is dismissed with Escape', async () => {
      const user = userEvent.setup({ delay: null });
      const { deleteWallet } = renderWalletScreen();
      await chooseDeleteInTheWalletMenu(user);
      const dialog = await deletionDialog();

      await user.keyboard('{Escape}');

      await waitFor(() => expect(dialog).not.toBeVisible());
      expect(deleteWallet).not.toHaveBeenCalled();
    });

    it('says in our own words why a wallet that still trades was not deleted, and keeps it listed', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({ deleteWallet: vi.fn().mockRejectedValue(refusedBecauseStillTrading()) });
      await chooseDeleteInTheWalletMenu(user);

      const dialog = await deletionDialog();

      await user.click(within(dialog).getByRole('button', { name: 'trading.wallets.delete' }));

      expect(await screen.findByText('trading.wallets.deleteRefusedTitle')).toBeInTheDocument();
      expect(screen.getByText('trading.wallets.deleteRefusedDescription')).toBeInTheDocument();
      expect(screen.queryByText(BACKEND_REFUSAL_TEXT)).not.toBeInTheDocument();
      await waitFor(() => expect(dialog).not.toBeVisible());
      expect(screen.getByText('Main live')).toBeInTheDocument();
    });

    describe('when Binance refuses the key of a wallet with open activity', () => {
      const askToDelete = async (deleteWallet: ReturnType<typeof vi.fn>) => {
        const user = userEvent.setup({ delay: null });
        renderWalletScreen({ deleteWallet });
        await chooseDeleteInTheWalletMenu(user);
        const dialog = await deletionDialog();
        const confirm = within(dialog).getByRole('button', { name: 'trading.wallets.delete' });
        await user.click(confirm);
        await within(dialog).findByText('trading.dialogs.deleteWallet.message.exchangeKeyRefused');
        return { user, dialog, confirm };
      };

      it('keeps the dialog open with the warning in place of the description', async () => {
        const deleteWallet = vi.fn().mockRejectedValue(refusedBecauseOfTheKey());

        const { dialog, confirm } = await askToDelete(deleteWallet);

        expect(dialog).toBeVisible();
        expect(within(dialog).queryByText('trading.dialogs.deleteWallet.description')).not.toBeInTheDocument();
        expect(confirm).toBeEnabled();
        expect(shownToasts()).toHaveLength(0);
        expect(deleteWallet.mock.calls).toEqual([[{ id: 'wallet-1', leaveExchangePositionsOpen: false }]]);
      });

      it('deletes when the warning is confirmed', async () => {
        const deleteWallet = vi.fn().mockRejectedValueOnce(refusedBecauseOfTheKey()).mockResolvedValue({ success: true });
        const { user, dialog, confirm } = await askToDelete(deleteWallet);

        await user.click(confirm);

        await waitFor(() => expect(dialog).not.toBeVisible());
        expect(deleteWallet).toHaveBeenCalledTimes(2);
        expect(deleteWallet).toHaveBeenLastCalledWith({ id: 'wallet-1', leaveExchangePositionsOpen: true });
        expect(shownToasts()).toHaveLength(0);
      });

      it('does not confirm the warning with the Enter key still held from the first confirmation', async () => {
        const user = userEvent.setup({ delay: null });
        const deleteWallet = vi.fn().mockRejectedValue(refusedBecauseOfTheKey());
        renderWalletScreen({ deleteWallet });
        await chooseDeleteInTheWalletMenu(user);
        const dialog = await deletionDialog();

        fireEvent.keyDown(dialog, { key: 'Enter' });
        await within(dialog).findByText('trading.dialogs.deleteWallet.message.exchangeKeyRefused');
        const wasHeldKeySwallowed = !fireEvent.keyDown(dialog, { key: 'Enter', repeat: true });

        expect(wasHeldKeySwallowed).toBe(true);
        expect(deleteWallet).toHaveBeenCalledTimes(1);

        fireEvent.keyDown(dialog, { key: 'Enter' });

        expect(deleteWallet).toHaveBeenCalledTimes(2);
        expect(deleteWallet).toHaveBeenLastCalledWith({ id: 'wallet-1', leaveExchangePositionsOpen: true });
      });

      it('says the wallet still trades when the key works again by the second confirmation', async () => {
        const deleteWallet = vi.fn().mockRejectedValueOnce(refusedBecauseOfTheKey()).mockRejectedValue(refusedBecauseStillTrading());
        const { user, dialog, confirm } = await askToDelete(deleteWallet);

        await user.click(confirm);

        expect((await theOnlyToast('trading.wallets.deleteRefusedTitle')).getByText('trading.wallets.deleteRefusedDescription')).toBeInTheDocument();
        await waitFor(() => expect(dialog).not.toBeVisible());
      });

      it('starts again without the warning after it is cancelled', async () => {
        const deleteWallet = vi.fn().mockRejectedValue(refusedBecauseOfTheKey());
        const { user, dialog } = await askToDelete(deleteWallet);
        await user.click(within(dialog).getByRole('button', { name: 'common.cancel' }));
        await waitFor(() => expect(dialog).not.toBeVisible());

        await chooseDeleteInTheWalletMenu(user);

        const reopened = await deletionDialog();
        expect(within(reopened).getByText('trading.dialogs.deleteWallet.description')).toBeInTheDocument();
        await user.click(within(reopened).getByRole('button', { name: 'trading.wallets.delete' }));
        expect(deleteWallet).toHaveBeenLastCalledWith({ id: 'wallet-1', leaveExchangePositionsOpen: false });
      });
    });

    it('shows the reason the backend gave when the deletion fails for another cause', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({ deleteWallet: vi.fn().mockRejectedValue(failedOnTheServer(DELETION_REASON)) });
      await chooseDeleteInTheWalletMenu(user);

      const dialog = await deletionDialog();

      await user.click(within(dialog).getByRole('button', { name: 'trading.wallets.delete' }));

      expect((await theOnlyToast('trading.wallets.deleteFailed')).getByText(DELETION_REASON)).toBeInTheDocument();
      expect(screen.queryByText('trading.wallets.deleteRefusedTitle')).not.toBeInTheDocument();
      await waitFor(() => expect(dialog).not.toBeVisible());
    });
  });

  describe('syncing a wallet with the exchange', () => {
    prepareWalletScreen();

    it('shows the reason the backend gave when the balance sync fails', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({
        syncBalance: vi.fn().mockRejectedValue(failedOnTheServer(SYNC_REASON)),
        syncTransfers: vi.fn().mockResolvedValue({}),
      });

      await user.click(screen.getByRole('button', { name: 'trading.wallets.syncBalance' }));

      expect((await theOnlyToast('trading.wallets.syncFailed')).getByText(SYNC_REASON)).toBeInTheDocument();
    });

    it('names the transfers when only their sync fails', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({
        syncBalance: vi.fn().mockResolvedValue({}),
        syncTransfers: vi.fn().mockRejectedValue(failedOnTheServer(SYNC_REASON)),
      });

      await user.click(screen.getByRole('button', { name: 'trading.wallets.syncBalance' }));

      expect((await theOnlyToast('trading.wallets.syncTransfersFailed')).getByText(SYNC_REASON)).toBeInTheDocument();
    });

    it('names the balance, once, when the balance and the transfers both fail', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({
        syncBalance: vi.fn().mockRejectedValue(failedOnTheServer(SYNC_REASON)),
        syncTransfers: vi.fn().mockRejectedValue(failedOnTheServer(BACKFILL_REASON)),
      });

      await user.click(screen.getByRole('button', { name: 'trading.wallets.syncBalance' }));

      expect((await theOnlyToast('trading.wallets.syncFailed')).getByText(SYNC_REASON)).toBeInTheDocument();
    });

    it('names the balance when the history was backfilled and only the balance sync fails', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({
        fullResyncIncome: vi.fn().mockResolvedValue({}),
        syncBalance: vi.fn().mockRejectedValue(failedOnTheServer(SYNC_REASON)),
      });

      await chooseInTheWalletMenu(user, 'trading.wallets.backfillHistory');

      expect((await theOnlyToast('trading.wallets.syncFailed')).getByText(SYNC_REASON)).toBeInTheDocument();
    });

    it('shows the reason the backend gave when the history backfill fails', async () => {
      const user = userEvent.setup({ delay: null });
      const { syncBalance } = renderWalletScreen({
        fullResyncIncome: vi.fn().mockRejectedValue(failedOnTheServer(BACKFILL_REASON)),
      });

      await chooseInTheWalletMenu(user, 'trading.wallets.backfillHistory');

      expect((await theOnlyToast('trading.wallets.backfillFailed')).getByText(BACKFILL_REASON)).toBeInTheDocument();
      expect(syncBalance).not.toHaveBeenCalled();
    });

    it('shows the reason the backend gave when the audit fails', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({ runFullAudit: vi.fn().mockRejectedValue(failedOnTheServer(AUDIT_REASON)) });

      await chooseInTheWalletMenu(user, 'trading.wallets.runFullAudit');

      expect((await theOnlyToast('trading.wallets.auditFailed')).getByText(AUDIT_REASON)).toBeInTheDocument();
    });

    it('shows no toast after a balance sync that works', async () => {
      const user = userEvent.setup({ delay: null });
      const sync = pendingUntilSettled();
      renderWalletScreen({ syncBalance: vi.fn(() => sync.promise), syncTransfers: vi.fn().mockResolvedValue({}) });
      const syncButton = screen.getByRole('button', { name: 'trading.wallets.syncBalance' });

      await user.click(syncButton);
      await waitFor(() => expect(syncButton).toBeDisabled());
      sync.settle();
      await waitFor(() => expect(syncButton).toBeEnabled());

      expect(shownToasts()).toHaveLength(0);
    });

    it('shows no toast after a history backfill that works', async () => {
      const user = userEvent.setup({ delay: null });
      const backfill = pendingUntilSettled();
      const { syncBalance } = renderWalletScreen({
        fullResyncIncome: vi.fn(() => backfill.promise),
        syncBalance: vi.fn().mockResolvedValue({}),
      });
      const syncButton = screen.getByRole('button', { name: 'trading.wallets.syncBalance' });

      await chooseInTheWalletMenu(user, 'trading.wallets.backfillHistory');
      await waitFor(() => expect(syncButton).toBeDisabled());
      backfill.settle();
      await waitFor(() => expect(syncButton).toBeEnabled());

      expect(syncBalance).toHaveBeenCalledWith('wallet-1');
      expect(shownToasts()).toHaveLength(0);
    });

    it('shows the audit summary and no error after an audit that works', async () => {
      const user = userEvent.setup({ delay: null });
      renderWalletScreen({
        runFullAudit: vi.fn().mockResolvedValue({ success: true, incomeInserted: 2, auditFixed: 1 }),
      });

      await chooseInTheWalletMenu(user, 'trading.wallets.runFullAudit');

      expect(await screen.findByText('trading.wallets.auditDone {"inserted":2,"fixed":1}')).toBeInTheDocument();
      expect(shownToasts()).toHaveLength(1);
      expect(screen.queryByText('trading.wallets.auditFailed')).not.toBeInTheDocument();
    });
  });
});

describe('WalletManager balance', () => {
  const renderWallet = (wallet: Record<string, unknown>) => {
    useBackendWalletMock.mockReturnValue(walletHook({ wallets: [{ ...LIVE_WALLET, ...wallet }] }));
    return render(<ChakraProvider value={defaultSystem}><WalletManager /></ChakraProvider>);
  };

  it('shows the total value and the free USDT of a live spot wallet', () => {
    renderWallet({ marketType: 'SPOT', exchange: 'BINANCE', currentBalance: '1500', totalWalletBalance: '1600' });

    expect(screen.getByText('USDT 2,100.00')).toBeInTheDocument();
    expect(screen.getByText(/trading\.wallets\.freeBalance/)).toBeInTheDocument();
    expect(screen.getByText('USDT 1,500.00')).toBeInTheDocument();
  });

  it('shows one balance for a futures wallet', () => {
    renderWallet({ marketType: 'FUTURES', exchange: 'BINANCE', totalWalletBalance: '1600' });

    expect(screen.getByText('USDT 1,500.00')).toBeInTheDocument();
    expect(screen.queryByText(/trading\.wallets\.freeBalance/)).not.toBeInTheDocument();
  });
});
