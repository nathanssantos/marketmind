import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ColorModeProvider } from '@renderer/components/ui/color-mode';

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const OPEN_TRAILING_STOP = 'open trailing stop';
const TRAILING_SWITCH_LABEL = 'watcherManager.trailingStop.enabled';

interface SymbolRow {
  useIndividualConfig: boolean;
  trailingStopEnabled: boolean | null;
}

const { symbolConfigQuery, walletConfigQuery, updateSymbolTrailingConfig, trailingUpdateOptions, toastError } = vi.hoisted(() => ({
  trailingUpdateOptions: { current: undefined as { onError?: (error: Error) => void } | undefined },
  toastError: vi.fn(),
  symbolConfigQuery: vi.fn(),
  walletConfigQuery: vi.fn(),
  updateSymbolTrailingConfig: vi.fn(),
}));

const walletConfigWithTrailingOn = {
  trailingStopEnabled: true,
  trailingActivationPercentLong: '0.9',
  trailingActivationPercentShort: '1.272',
  trailingDistancePercentLong: '0.6',
  trailingDistancePercentShort: '0.15',
  useAdaptiveTrailing: true,
  trailingDistanceMode: 'fixed',
  trailingStopOffsetPercent: '0.002',
  trailingActivationModeLong: 'auto',
  trailingActivationModeShort: 'auto',
  trailingStopIndicatorInterval: '30m',
};

vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: WALLET_ID } }) }));
vi.mock('@renderer/hooks/usePollingInterval', () => ({ usePollingInterval: () => false }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), info: vi.fn(), error: toastError }) }));
vi.mock('@renderer/components/Chart/TimeframeSelector', () => ({ TimeframeSelector: () => null }));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    useUtils: () => ({ trading: { getSymbolTrailingConfig: { invalidate: vi.fn() } } }),
    auth: { me: { useQuery: () => ({ data: { id: 'test-user' }, isLoading: false, error: null }) } },
    preferences: {
      getByCategory: { useQuery: () => ({ data: {}, isLoading: false, isSuccess: true, error: null }) },
      set: { useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) },
    },
    trading: {
      getSymbolTrailingConfig: { useQuery: () => ({ data: symbolConfigQuery() }) },
      updateSymbolTrailingConfig: {
        useMutation: (options: typeof trailingUpdateOptions.current) => {
          trailingUpdateOptions.current = options;
          return { mutate: updateSymbolTrailingConfig, isPending: false };
        },
      },
    },
    autoTrading: { getConfig: { useQuery: () => ({ data: walletConfigQuery() }) } },
  },
}));

import { TrailingStopPopover } from './TrailingStopPopover';

const symbolRow = ({ useIndividualConfig, trailingStopEnabled }: SymbolRow) => ({
  useIndividualConfig,
  trailingStopEnabled,
  trailingActivationPercentLong: null,
  trailingActivationPercentShort: null,
  trailingDistancePercentLong: null,
  trailingDistancePercentShort: null,
  useAdaptiveTrailing: null,
  trailingDistanceMode: null,
  trailingStopOffsetPercent: null,
  trailingActivationModeLong: null,
  trailingActivationModeShort: null,
  trailingActivationPriceLong: null,
  trailingActivationPriceShort: null,
  manualTrailingActivatedLong: false,
  manualTrailingActivatedShort: false,
  indicatorInterval: null,
});

const renderPopover = (): void => {
  render(
    <ChakraProvider value={defaultSystem}>
      <ColorModeProvider>
        <TrailingStopPopover symbol={SYMBOL} triggerElement={<button type="button">{OPEN_TRAILING_STOP}</button>} />
      </ColorModeProvider>
    </ChakraProvider>,
  );
};

const openTicketTrailingStop = async (storedSymbolRow: SymbolRow | null): Promise<void> => {
  symbolConfigQuery.mockReturnValue(storedSymbolRow ? symbolRow(storedSymbolRow) : null);
  renderPopover();
  fireEvent.click(screen.getByRole('button', { name: OPEN_TRAILING_STOP }));
  await screen.findByText(TRAILING_SWITCH_LABEL);
};

const trailingSwitch = (): HTMLElement => {
  let row: HTMLElement | null = screen.getByText(TRAILING_SWITCH_LABEL);
  while (row && within(row).queryAllByRole('checkbox').length === 0) row = row.parentElement;
  if (!row) throw new Error('The trailing stop row has no switch');
  return within(row).getByRole('checkbox');
};

const flipTrailingSwitchAndLetTheUpdateGoOut = async (): Promise<void> => {
  await userEvent.click(trailingSwitch());
  await waitFor(() => expect(updateSymbolTrailingConfig).toHaveBeenCalled());
};

describe('TrailingStopPopover in the trade ticket', () => {
  beforeEach(() => {
    symbolConfigQuery.mockReset();
    walletConfigQuery.mockReset();
    updateSymbolTrailingConfig.mockReset();
    walletConfigQuery.mockReturnValue(walletConfigWithTrailingOn);
  });

  it('shows the toast of the chart, with the reason, when the update is refused', () => {
    symbolConfigQuery.mockReturnValue(null);
    renderPopover();

    trailingUpdateOptions.current?.onError?.(new Error('Wallet is locked'));

    expect(toastError.mock.calls).toEqual([['positionTrailingStop.activationFailed', 'Wallet is locked']]);
  });

  describe('when no config stores an activation level', () => {
    it('shows 90% for the LONG and for the SHORT', async () => {
      walletConfigQuery.mockReturnValue(undefined);

      await openTicketTrailingStop({ useIndividualConfig: true, trailingStopEnabled: true });

      expect(screen.getAllByText('90.0%')).toHaveLength(2);
    });
  });

  describe('shows whether a position opened from the ticket would trail on the symbol', () => {
    it('shows trailing off when the symbol has no own config, whatever the wallet default says', async () => {
      await openTicketTrailingStop(null);

      expect(trailingSwitch()).not.toBeChecked();
    });

    it('shows trailing off when the symbol uses its own config but never turned trailing on', async () => {
      await openTicketTrailingStop({ useIndividualConfig: true, trailingStopEnabled: null });

      expect(trailingSwitch()).not.toBeChecked();
    });

    it('shows trailing off when the symbol stored trailing on but does not use its own config', async () => {
      await openTicketTrailingStop({ useIndividualConfig: false, trailingStopEnabled: true });

      expect(trailingSwitch()).not.toBeChecked();
    });

    it('shows trailing off when the symbol turned its own trailing off', async () => {
      await openTicketTrailingStop({ useIndividualConfig: true, trailingStopEnabled: false });

      expect(trailingSwitch()).not.toBeChecked();
    });

    it('shows trailing on when the symbol turned its own trailing on', async () => {
      await openTicketTrailingStop({ useIndividualConfig: true, trailingStopEnabled: true });

      expect(trailingSwitch()).toBeChecked();
    });
  });

  describe('the settings of the symbol', () => {
    it.each([
      { stored: 'has no own config', row: null },
      { stored: 'has its own config off', row: { useIndividualConfig: false, trailingStopEnabled: true } },
    ])('shows the trailing switch alone when the symbol $stored', async ({ row }) => {
      await openTicketTrailingStop(row);

      expect(trailingSwitch()).toBeInTheDocument();
      expect(screen.getAllByRole('checkbox')).toHaveLength(1);
      expect(screen.queryByText('positionTrailingStop.useGlobalConfig')).not.toBeInTheDocument();
      expect(screen.queryByText('positionTrailingStop.useIndividualConfig')).not.toBeInTheDocument();
      expect(screen.queryByText('watcherManager.trailingStop.trailingDistanceLong')).not.toBeInTheDocument();
    });

    it('shows the settings and the own config switch when trailing is on for the symbol', async () => {
      await openTicketTrailingStop({ useIndividualConfig: true, trailingStopEnabled: true });

      expect(screen.getByText('positionTrailingStop.useIndividualConfig')).toBeInTheDocument();
      expect(screen.getByText('watcherManager.trailingStop.trailingDistanceLong')).toBeInTheDocument();
    });
  });

  describe('turning trailing on', () => {
    it.each([
      { stored: 'has no own config', row: null },
      { stored: 'has its own config off', row: { useIndividualConfig: false, trailingStopEnabled: null } },
      { stored: 'has its own config off and trailing already stored on', row: { useIndividualConfig: false, trailingStopEnabled: true } },
    ])('turns the own config on in the same write when the symbol $stored', async ({ row }) => {
      await openTicketTrailingStop(row);

      await flipTrailingSwitchAndLetTheUpdateGoOut();

      expect(updateSymbolTrailingConfig).toHaveBeenCalledTimes(1);
      expect(updateSymbolTrailingConfig).toHaveBeenCalledWith({ walletId: WALLET_ID, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled: true });
    });

    it('stores trailing on for a symbol whose own config never touched the switch', async () => {
      await openTicketTrailingStop({ useIndividualConfig: true, trailingStopEnabled: null });

      await flipTrailingSwitchAndLetTheUpdateGoOut();

      expect(updateSymbolTrailingConfig).toHaveBeenCalledTimes(1);
      expect(updateSymbolTrailingConfig).toHaveBeenCalledWith({ walletId: WALLET_ID, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled: true });
    });

    it('stores trailing on again after the chart turned it off for the symbol', async () => {
      await openTicketTrailingStop({ useIndividualConfig: true, trailingStopEnabled: false });

      await flipTrailingSwitchAndLetTheUpdateGoOut();

      expect(updateSymbolTrailingConfig).toHaveBeenCalledTimes(1);
      expect(updateSymbolTrailingConfig).toHaveBeenCalledWith({ walletId: WALLET_ID, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled: true });
    });
  });

  describe('turning trailing off', () => {
    it('stores trailing off and leaves the own config on, with the values typed in it', async () => {
      await openTicketTrailingStop({ useIndividualConfig: true, trailingStopEnabled: true });

      await flipTrailingSwitchAndLetTheUpdateGoOut();

      expect(updateSymbolTrailingConfig).toHaveBeenCalledTimes(1);
      expect(updateSymbolTrailingConfig).toHaveBeenCalledWith({ walletId: WALLET_ID, symbol: SYMBOL, useIndividualConfig: true, trailingStopEnabled: false });
    });
  });
});
