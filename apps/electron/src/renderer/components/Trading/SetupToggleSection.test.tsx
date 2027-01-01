import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ListedStrategy {
  id: string;
  name: string;
  enabled: boolean;
}

const { mutate, state } = vi.hoisted(() => ({
  mutate: vi.fn(),
  state: {
    wallet: { id: 'w1' } as { id: string } | null,
    enabledSetupTypes: ['alpha'],
    strategies: [] as ListedStrategy[],
    isLoading: false,
  },
}));

vi.mock('../../hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: state.wallet }) }));
vi.mock('../../hooks/useSaveAutoTradingConfig', () => ({ useSaveAutoTradingConfig: () => ({ mutate, isPending: false }) }));
vi.mock('../../hooks/useSetupDetection', () => ({
  useStrategyList: () => ({ data: state.strategies, isLoading: state.isLoading }),
}));
vi.mock('../../utils/trpc', () => ({
  trpc: {
    autoTrading: {
      getConfig: { useQuery: () => ({ data: { enabledSetupTypes: state.enabledSetupTypes }, isLoading: false }) },
    },
  },
}));

import { SetupToggleSection } from './SetupToggleSection';

const strategy = (id: string, enabled = true): ListedStrategy => ({ id, name: `Setup ${id}`, enabled });

const openSection = (): void => {
  render(
    <ChakraProvider value={defaultSystem}>
      <SetupToggleSection />
    </ChakraProvider>,
  );
  fireEvent.click(screen.getByText('setupConfig.enabledSetups'));
};

const toggle = (label: string): void => {
  fireEvent.click(screen.getByText(label).closest('label')?.querySelector('input') as HTMLElement);
};

describe('SetupToggleSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(state, {
      wallet: { id: 'w1' },
      enabledSetupTypes: ['alpha'],
      strategies: [strategy('alpha'), strategy('beta'), strategy('off', false)],
      isLoading: false,
    });
  });

  it('counts the enabled setups among the ones that can be used', () => {
    openSection();
    expect(screen.getByText('1/2')).toBeInTheDocument();
    expect(screen.queryByText('Setup off')).toBeNull();
    expect(screen.queryByPlaceholderText('common.search')).toBeNull();
  });

  it('turns one setup on and another off', async () => {
    openSection();
    toggle('Setup beta');
    await waitFor(() => expect(mutate).toHaveBeenLastCalledWith({ walletId: 'w1', enabledSetupTypes: ['alpha', 'beta'] }));
    toggle('Setup alpha');
    await waitFor(() => expect(mutate).toHaveBeenLastCalledWith({ walletId: 'w1', enabledSetupTypes: [] }));
  });

  it('turns every setup on when one is off', async () => {
    openSection();
    toggle('setupConfig.toggleAll');
    await waitFor(() => expect(mutate).toHaveBeenCalledWith({ walletId: 'w1', enabledSetupTypes: ['alpha', 'beta'] }));
  });

  it('turns every setup off when all are on', async () => {
    state.enabledSetupTypes = ['alpha', 'beta'];
    openSection();
    toggle('setupConfig.toggleAll');
    await waitFor(() => expect(mutate).toHaveBeenCalledWith({ walletId: 'w1', enabledSetupTypes: [] }));
  });

  it('searches a long list by name', () => {
    state.strategies = Array.from({ length: 9 }, (_, position) => strategy(`s${position}`));
    openSection();
    const search = screen.getByPlaceholderText('common.search');
    fireEvent.change(search, { target: { value: 'SETUP S3' } });
    expect(screen.getByText('Setup s3')).toBeInTheDocument();
    expect(screen.queryByText('Setup s4')).toBeNull();
    fireEvent.change(search, { target: { value: 'nothing' } });
    expect(screen.getByText('common.noResults')).toBeInTheDocument();
  });

  it('says that there is no setup', () => {
    state.strategies = [];
    openSection();
    expect(screen.getByText('setupConfig.noStrategiesAvailable')).toBeInTheDocument();
  });

  it('asks for a wallet', () => {
    state.wallet = null;
    render(
      <ChakraProvider value={defaultSystem}>
        <SetupToggleSection />
      </ChakraProvider>,
    );
    expect(screen.getByText('tradingProfiles.noWallet')).toBeInTheDocument();
  });
});
