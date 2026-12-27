import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { WalletType } from '@marketmind/types';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { OpportunityCostSection } from './OpportunityCostSection';
import type { WatcherConfig } from './types';

const TEXT = 'settings.algorithmicAutoTrading.opportunityCost';

const renderSection = (walletType: WalletType, staleTradeAction: WatcherConfig['staleTradeAction']) => {
  const onConfigUpdate = vi.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <OpportunityCostSection
        config={{ opportunityCostEnabled: true, staleTradeAction } as WatcherConfig}
        walletId="wallet-1"
        walletType={walletType}
        onConfigUpdate={onConfigUpdate}
        onFilterToggle={vi.fn()}
        isPending={false}
      />
    </ChakraProvider>,
  );
  return { onConfigUpdate };
};

const actionsOfferedFrom = async (shownAction: string): Promise<(string | null)[]> => {
  await userEvent.click(screen.getByText(shownAction));
  return within(await screen.findByRole('listbox')).getAllByRole('option').map((option) => option.textContent);
};

describe('OpportunityCostSection', () => {
  it.each(['live', 'testnet'] as const)('does not offer closing a stale trade on a %s wallet', async (walletType) => {
    renderSection(walletType, 'TIGHTEN_STOP');

    expect(await actionsOfferedFrom(`${TEXT}.tightenStop`)).toEqual([`${TEXT}.alertOnly`, `${TEXT}.tightenStop`]);
  });

  it('offers closing a stale trade on a paper wallet', async () => {
    renderSection('paper', 'AUTO_CLOSE');

    expect(await actionsOfferedFrom(`${TEXT}.autoClose`)).toEqual([
      `${TEXT}.alertOnly`,
      `${TEXT}.tightenStop`,
      `${TEXT}.autoClose`,
    ]);
  });

  it('asks for an action, without saving one, when an exchange wallet has the closing action saved', () => {
    const { onConfigUpdate } = renderSection('live', 'AUTO_CLOSE');

    expect(screen.getByText(`${TEXT}.chooseAction`)).toBeInTheDocument();
    expect(screen.queryByText(`${TEXT}.autoClose`)).not.toBeInTheDocument();
    expect(onConfigUpdate).not.toHaveBeenCalled();
  });
});
