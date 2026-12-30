import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ordersByWallet, success } = vi.hoisted(() => ({
  ordersByWallet: {} as Record<string, unknown[]>,
  success: vi.fn(),
}));

vi.mock('react-i18next', () => {
  const t = (key: string): string => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('./useBackendWallet', () => {
  const list = { wallets: [{ id: 'first-wallet' }, { id: 'second-wallet' }], isLoading: false };
  return { useBackendWallet: () => list };
});
vi.mock('./useBackendTrading', () => ({ useBackendTrading: (walletId: string) => ({ orders: ordersByWallet[walletId] ?? [] }) }));
vi.mock('./useToast', () => ({ useToast: () => ({ success, info: vi.fn(), warning: vi.fn() }) }));
vi.mock('./useNotification', () => ({ useNotification: () => ({ showNotification: vi.fn(), isSupported: false }) }));

import { useUIStore } from '../store/uiStore';
import { useOrderNotifications } from './useOrderNotifications';

const order = (status: string) => ({ orderId: 1, status, side: 'BUY', symbol: 'BTCUSDT', origQty: '1', price: '100' });

describe('useOrderNotifications', () => {
  beforeEach(() => {
    success.mockClear();
    useUIStore.setState({ activeWalletId: 'second-wallet' });
  });

  it('tells when an order of the active wallet fills', () => {
    ordersByWallet['second-wallet'] = [order('NEW')];
    const { rerender } = renderHook(useOrderNotifications);

    ordersByWallet['second-wallet'] = [order('FILLED')];
    rerender();

    expect(success).toHaveBeenCalledOnce();
  });
});
