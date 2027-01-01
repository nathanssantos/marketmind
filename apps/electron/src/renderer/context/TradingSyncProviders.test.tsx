import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { providerProps, walletList } = vi.hoisted(() => ({
  providerProps: vi.fn(),
  walletList: { wallets: [{ id: 'first-wallet' }, { id: 'second-wallet' }], isLoading: false },
}));

vi.mock('../hooks/useBackendWallet', () => ({ useBackendWallet: () => walletList }));
vi.mock('./OptimisticOrderOverridesProvider', () => ({
  OptimisticOrderOverridesProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('./RealtimeTradingSyncContext', () => ({
  RealtimeTradingSyncProvider: ({ children, ...props }: { children: ReactNode }) => {
    providerProps(props);
    return children;
  },
}));

import { useUIStore } from '../store/uiStore';
import { TradingSyncProviders } from './TradingSyncProviders';

describe('TradingSyncProviders', () => {
  beforeEach(() => useUIStore.setState({ activeWalletId: 'second-wallet' }));

  it('follows the wallet the charts show, also after a switch, and the balances of every wallet', () => {
    const allWalletIds = ['first-wallet', 'second-wallet'];
    render(<TradingSyncProviders>{null}</TradingSyncProviders>);
    expect(providerProps).toHaveBeenLastCalledWith({ walletId: 'second-wallet', allWalletIds, showsNotices: true });

    act(() => useUIStore.setState({ activeWalletId: 'first-wallet' }));
    expect(providerProps).toHaveBeenLastCalledWith({ walletId: 'first-wallet', allWalletIds, showsNotices: true });
  });
});
