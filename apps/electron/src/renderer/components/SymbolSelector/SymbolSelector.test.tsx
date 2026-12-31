import type { ComponentProps } from 'react';
import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { useBackendCustomSymbols } from '../../hooks/useBackendCustomSymbols';
import { useSearchSymbols } from '../../hooks/useSearchSymbols';
import { SymbolSelector } from './SymbolSelector';

vi.mock('../../hooks/useActiveWallet', () => ({
  useActiveWallet: vi.fn(() => ({
    activeWalletId: 'test-wallet-id',
    activeWallet: null,
    wallets: [],
    isLoading: false,
    setActiveWalletId: vi.fn(),
  })),
}));

vi.mock('../../utils/trpc', () => ({
  trpc: {
    trading: {
      getTradeExecutions: {
        useQuery: vi.fn(() => ({ data: undefined })),
      },
    },
    autoTrading: {
      getActiveExecutions: {
        useQuery: vi.fn(() => ({ data: undefined })),
      },
    },
    kline: {
      getActiveSymbols: {
        useQuery: vi.fn(() => ({ data: [] })),
      },
    },
    useUtils: vi.fn(() => ({
      kline: { getActiveSymbols: { invalidate: vi.fn() } },
    })),
  },
}));

vi.mock('../../hooks/useActiveChartSymbols', () => ({
  useActiveChartSymbols: vi.fn(() => new Set<string>()),
}));

vi.mock('../../hooks/useBackendCustomSymbols', () => ({
  useBackendCustomSymbols: vi.fn(() => ({
    customSymbols: { data: [], isLoading: false },
    createCustomSymbol: { mutateAsync: vi.fn() },
    updateCustomSymbol: { mutateAsync: vi.fn() },
    deleteCustomSymbol: { mutateAsync: vi.fn() },
    rebalanceCustomSymbol: { mutateAsync: vi.fn() },
  })),
}));

vi.mock('../../hooks/useSearchSymbols', () => ({
  useSearchSymbols: vi.fn(() => ({
    data: [
      { symbol: 'BTCUSDT', displayName: 'Bitcoin / USDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
      { symbol: 'ETHUSDT', displayName: 'Ethereum / USDT', baseAsset: 'ETH', quoteAsset: 'USDT' },
    ],
    isLoading: false,
  })),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/renderer/components/ui/Tooltip', () => ({
  TooltipWrapper: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('SymbolSelector', () => {
  let mockOnChange: Mock<ComponentProps<typeof SymbolSelector>['onChange']>;
  let user: ReturnType<typeof userEvent.setup>;

  beforeEach(() => {
    mockOnChange = vi.fn();
    user = userEvent.setup();
  });

  const renderWithChakra = (component: React.ReactElement) => {
    return render(
      <ChakraProvider value={defaultSystem}>
        {component}
      </ChakraProvider>
    );
  };

  it('opens a custom symbol from the list on spot, the market of its live candles', async () => {
    const backend = vi.mocked(useBackendCustomSymbols)();
    vi.mocked(useBackendCustomSymbols).mockReturnValue({
      ...backend,
      customSymbols: { ...backend.customSymbols, data: [{ id: 1, symbol: 'POLITIFI', name: 'PolitiFi Index' }] },
    } as never);
    renderWithChakra(<SymbolSelector value="BTCUSDT" marketType="FUTURES" onChange={mockOnChange} onMarketTypeChange={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'symbolSelector.label' }));
    await user.click(await screen.findByText('PolitiFi Index'));

    expect(mockOnChange).toHaveBeenCalledWith('POLITIFI', 'SPOT');
    vi.mocked(useBackendCustomSymbols).mockReturnValue(backend);
  });

  it('opens a searched custom symbol on spot and a searched real symbol on the chosen market', async () => {
    const searchResult = vi.mocked(useSearchSymbols)('');
    vi.mocked(useSearchSymbols).mockReturnValue({
      data: [
        { symbol: 'POLITIFI', displayName: 'PolitiFi Index', baseAsset: 'POLITIFI', quoteAsset: 'INDEX', isCustom: true },
        { symbol: 'POLUSDT', displayName: 'POL/USDT', baseAsset: 'POL', quoteAsset: 'USDT' },
      ],
      isLoading: false,
    });
    renderWithChakra(<SymbolSelector value="BTCUSDT" marketType="FUTURES" onChange={mockOnChange} onMarketTypeChange={vi.fn()} />);
    const search = async (name: string) => {
      await user.click(screen.getByRole('button', { name: 'symbolSelector.label' }));
      await user.type(await screen.findByPlaceholderText('symbolSelector.searchPlaceholder'), 'POL');
      await user.click(await screen.findByText(name));
    };

    await search('PolitiFi Index FUTURES');
    await search('POL/USDT FUTURES');

    expect(mockOnChange.mock.calls).toEqual([['POLITIFI', 'SPOT'], ['POLUSDT', 'FUTURES']]);
    vi.mocked(useSearchSymbols).mockReturnValue(searchResult);
  });

  it('keeps the search field focused when the list opens with the market buttons above it', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    renderWithChakra(<SymbolSelector value="BTCUSDT" marketType="FUTURES" onChange={mockOnChange} onMarketTypeChange={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'symbolSelector.label' }));
    await waitFor(() => expect(focus).toHaveBeenCalledWith({ preventScroll: true }));

    expect(screen.getByPlaceholderText('symbolSelector.searchPlaceholder')).toHaveFocus();
    focus.mockRestore();
  });

  it('should render symbol selector button', () => {
    renderWithChakra(
      <SymbolSelector
        value="BTCUSDT"
        onChange={mockOnChange}
        marketType="FUTURES"
        onMarketTypeChange={vi.fn()}
      />
    );

    expect(screen.getByText('BTC')).toBeInTheDocument();
  });

  it('should display current symbol', () => {
    renderWithChakra(
      <SymbolSelector
        value="ETHUSDT"
        onChange={mockOnChange}
        marketType="FUTURES"
        onMarketTypeChange={vi.fn()}
      />
    );

    expect(screen.getByText('ETH')).toBeInTheDocument();
  });

  it('should display symbol without USDT suffix when not in popular list', () => {
    renderWithChakra(
      <SymbolSelector
        value="XYZUSDT"
        onChange={mockOnChange}
        marketType="FUTURES"
        onMarketTypeChange={vi.fn()}
      />
    );

    expect(screen.getByText('XYZ')).toBeInTheDocument();
  });

  it('should render IconButton with coins icon', () => {
    renderWithChakra(
      <SymbolSelector
        value="BTCUSDT"
        onChange={mockOnChange}
        marketType="FUTURES"
        onMarketTypeChange={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'symbolSelector.label' })).toBeInTheDocument();
  });

  it('should open popover when button is clicked', async () => {
    renderWithChakra(
      <SymbolSelector
        value="BTCUSDT"
        onChange={mockOnChange}
        marketType="FUTURES"
        onMarketTypeChange={vi.fn()}
      />
    );

    const button = screen.getByRole('button', { name: 'symbolSelector.label' });
    await user.click(button);

    await waitFor(() => {
      expect(screen.getByPlaceholderText('symbolSelector.searchPlaceholder')).toBeInTheDocument();
    });
  });

  it('should show popular symbols initially', async () => {
    renderWithChakra(
      <SymbolSelector
        value="BTCUSDT"
        onChange={mockOnChange}
        marketType="FUTURES"
        onMarketTypeChange={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'symbolSelector.label' }));

    await waitFor(() => {
      expect(screen.getByText('Bitcoin / USDT')).toBeInTheDocument();
      expect(screen.getByText('Ethereum / USDT')).toBeInTheDocument();
    });
  });

  it('should call onChange when selecting a symbol', async () => {
    renderWithChakra(
      <SymbolSelector
        value="BTCUSDT"
        onChange={mockOnChange}
        marketType="FUTURES"
        onMarketTypeChange={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'symbolSelector.label' }));

    await waitFor(() => {
      expect(screen.getByText('Ethereum / USDT')).toBeInTheDocument();
    });

    await user.click(screen.getByText('Ethereum / USDT'));

    expect(mockOnChange).toHaveBeenCalledWith('ETHUSDT', 'FUTURES');
  });

  it('should close popover after selecting a symbol', async () => {
    renderWithChakra(
      <SymbolSelector
        value="BTCUSDT"
        onChange={mockOnChange}
        marketType="FUTURES"
        onMarketTypeChange={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'symbolSelector.label' }));

    const ethOption = await screen.findByText('Ethereum / USDT');
    await user.click(ethOption);

    await waitFor(() => {
      const trigger = screen.getByRole('button', { name: 'symbolSelector.label' });
      expect(trigger.closest('[data-part="trigger"]')).toHaveAttribute('data-state', 'closed');
    });
  });
});
