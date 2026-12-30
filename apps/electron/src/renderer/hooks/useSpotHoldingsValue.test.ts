import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const openTrades = vi.fn();
const prices = vi.fn();

vi.mock('@renderer/utils/trpc', () => ({
  trpc: { trading: { getTradeExecutions: { useQuery: (_input: unknown, { enabled }: { enabled: boolean }) => ({ data: enabled ? openTrades() : undefined }) } } },
}));
vi.mock('@renderer/store/priceStore', () => ({ usePricesForSymbols: () => prices() }));

import { useSpotHoldingsValue } from './useSpotHoldingsValue';

const WALLET = { id: 'w1', walletType: 'live', marketType: 'SPOT', exchange: 'BINANCE' } as const;

describe('useSpotHoldingsValue', () => {
  beforeEach(() => {
    openTrades.mockReturnValue([
      { symbol: 'BTCUSDT', quantity: '0.1', entryPrice: '50000' },
      { symbol: 'ETHUSDT', quantity: '2', entryPrice: '3000' },
    ]);
    prices.mockReturnValue({ BTCUSDT: 52_000 });
  });

  it('adds the open trades at the current price, or at the entry while no price arrived', () => {
    expect(renderHook(() => useSpotHoldingsValue(WALLET)).result.current).toBe(11_200);
  });

  it('is zero for a futures wallet', () => {
    expect(renderHook(() => useSpotHoldingsValue({ ...WALLET, marketType: 'FUTURES' })).result.current).toBe(0);
  });
});
