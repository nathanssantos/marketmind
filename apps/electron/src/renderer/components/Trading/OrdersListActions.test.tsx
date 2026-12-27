import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ColorModeProvider } from '@renderer/components/ui';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { useBackendTradingMock, uiState } = vi.hoisted(() => ({
  useBackendTradingMock: vi.fn(),
  uiState: {
    ordersFilterStatus: 'all',
    ordersSortBy: 'newest',
    ordersViewMode: 'table',
    ordersTableSortKey: 'createdAt',
    ordersTableSortDirection: 'desc',
  } as Record<string, unknown>,
}));

const wallet = { id: 'w1', currency: 'USDT', walletType: 'live', exchange: 'BINANCE', createdAt: new Date(0) };

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/hooks/useBackendTrading', () => ({ useBackendTrading: useBackendTradingMock }));
vi.mock('@renderer/hooks/useActiveWallet', () => ({
  useActiveWallet: () => ({ activeWallet: wallet, wallets: [wallet] }),
}));
vi.mock('@renderer/context/GlobalActionsContext', () => ({ useGlobalActionsOptional: () => undefined }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('@renderer/store/uiStore', () => ({
  useUIStore: (selector: (state: Record<string, unknown>) => unknown) => selector(uiState),
}));
vi.mock('@renderer/store/priceStore', () => ({ usePricesForSymbols: () => ({}) }));
vi.mock('@renderer/components/BrlValue', () => ({ BrlValue: () => null }));
vi.mock('./StrategyInfoPopover', () => ({ StrategyInfoPopover: () => null }));

import { OrdersList } from './OrdersList';

const CANCEL = 'trading.orders.cancel';
const CLOSE = 'trading.orders.close';

const openTrade = (setupType: string | null) => ({
  id: 'trade-1', walletId: 'w1', symbol: 'BTCUSDT', side: 'LONG', status: 'open', marketType: 'FUTURES', setupType,
  entryPrice: '50000', quantity: '0.01', openedAt: new Date(0), createdAt: new Date(0),
});

const exchangeOrder = (status: string) => ({
  orderId: '9001', walletId: 'w1', symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', status, marketType: 'FUTURES',
  price: '48000', origQty: '0.01', executedQty: status === 'PARTIALLY_FILLED' ? '0.004' : '0', createdAt: new Date(0),
});

const openTheMenuOf = async (rows: { orders?: unknown[]; tradeExecutions?: unknown[] }) => {
  useBackendTradingMock.mockReturnValue({
    orders: [], tradeExecutions: [], cancelOrder: vi.fn(), closeExecution: vi.fn(), cancelExecution: vi.fn(), ...rows,
  });
  render(
    <ChakraProvider value={defaultSystem}>
      <ColorModeProvider>
        <OrdersList />
      </ColorModeProvider>
    </ChakraProvider>,
  );
  await userEvent.setup().click(screen.getByRole('button', { name: 'Order options' }));
};

describe.each(['table', 'cards'])('the actions of a row in the %s view', (viewMode) => {
  beforeEach(() => {
    uiState['ordersViewMode'] = viewMode;
  });

  it.each([
    ['automatic', 'pin-inside'],
    ['manual', null],
  ])('offers Close and no Cancel for an open %s trade', async (_kind, setupType) => {
    await openTheMenuOf({ tradeExecutions: [openTrade(setupType)] });

    expect(await screen.findByRole('menuitem', { name: CLOSE })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: CANCEL })).toBeNull();
  });

  it.each([
    ['resting', 'NEW'],
    ['partly filled', 'PARTIALLY_FILLED'],
  ])('offers Cancel for a %s order', async (_kind, status) => {
    await openTheMenuOf({ orders: [exchangeOrder(status)] });

    expect(await screen.findByRole('menuitem', { name: CANCEL })).toBeDefined();
  });
});
