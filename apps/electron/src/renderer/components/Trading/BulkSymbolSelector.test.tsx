import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { market } = vi.hoisted(() => ({ market: { isLoadingTopCoins: false, asked: vi.fn() } }));

vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({
  useTopCoinsByMarketCap: (marketType: string, limit: number) => {
    market.asked(marketType, limit);
    return {
      topCoins: [
        { binanceSymbol: 'BTCUSDT', marketCapRank: 1 },
        { binanceSymbol: 'ETHUSDT', marketCapRank: 2 },
      ],
      isLoadingTopCoins: market.isLoadingTopCoins,
    };
  },
}));

import { BulkSymbolSelector } from './BulkSymbolSelector';

const renderSelector = (selectedSymbols: string[]) => {
  const onSymbolsChange = vi.fn();
  const onMarketTypeChange = vi.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <BulkSymbolSelector
        selectedSymbols={selectedSymbols}
        onSymbolsChange={onSymbolsChange}
        marketType="FUTURES"
        onMarketTypeChange={onMarketTypeChange}
        {...{ limit: 50, maxHeight: '200px' }}
      />
    </ChakraProvider>,
  );
  return { onSymbolsChange, onMarketTypeChange };
};

describe('BulkSymbolSelector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    market.isLoadingTopCoins = false;
  });

  it('lists the 50 largest coins of the market with their rank', () => {
    renderSelector([]);
    expect(market.asked).toHaveBeenCalledWith('FUTURES', 50);
    expect(screen.getByText('BTCUSDT')).toBeInTheDocument();
    expect(screen.getByText('#2')).toBeInTheDocument();
  });

  it('adds and removes one symbol', async () => {
    const { onSymbolsChange } = renderSelector(['BTCUSDT']);
    const [btc, eth] = screen.getAllByRole('checkbox', { hidden: true });
    fireEvent.click(eth as HTMLElement);
    await waitFor(() => expect(onSymbolsChange).toHaveBeenCalledWith(['BTCUSDT', 'ETHUSDT']));
    fireEvent.click(btc as HTMLElement);
    await waitFor(() => expect(onSymbolsChange).toHaveBeenCalledWith([]));
  });

  it('selects and clears the whole list', () => {
    const { onSymbolsChange } = renderSelector([]);
    fireEvent.click(screen.getByText('tradingProfiles.watchers.selectAll'));
    expect(onSymbolsChange).toHaveBeenLastCalledWith(['BTCUSDT', 'ETHUSDT']);
    fireEvent.click(screen.getByText('tradingProfiles.watchers.deselectAll'));
    expect(onSymbolsChange).toHaveBeenLastCalledWith([]);
  });

  it('changes the market', () => {
    const { onMarketTypeChange } = renderSelector(['BTCUSDT']);
    fireEvent.click(screen.getByText('trading.wallets.marketSpot'));
    expect(onMarketTypeChange).toHaveBeenCalledWith('SPOT');
  });

  it('lists nothing while the coins load', () => {
    market.isLoadingTopCoins = true;
    renderSelector([]);
    expect(screen.queryByText('BTCUSDT')).toBeNull();
    expect(screen.getByText('tradingProfiles.watchers.selectAll').closest('button')?.disabled).toBe(true);
  });
});
