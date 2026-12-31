import { ChakraProvider, createSystem, defaultBaseConfig } from '@chakra-ui/react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Order } from '@marketmind/types';
import { describe, expect, it, vi } from 'vitest';
import { TRADE_ROW_ORDER_ID } from './orderHelpers';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/store/uiStore', () => ({
  useUIStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ ordersTableSortKey: 'createdAt', ordersTableSortDirection: 'desc' }),
}));
vi.mock('@renderer/store/priceStore', () => ({ usePricesForSymbols: () => ({}) }));
vi.mock('@renderer/components/BrlValue', () => ({ BrlValue: () => null }));
vi.mock('./StrategyInfoPopover', () => ({ StrategyInfoPopover: () => null }));

import { OrderCard } from './OrderCard';
import { OrdersTableContent } from './OrdersTableContent';

const SYSTEM_WITHOUT_THEME = createSystem(defaultBaseConfig);
const CANCEL = 'trading.orders.cancel';
const CLOSE = 'trading.orders.close';

const row = (orderId: string, status: 'NEW' | 'FILLED'): Order => ({
  id: 'row-1', orderId, status, symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', price: '48000', origQty: '0.01', executedQty: '0',
}) as Order;

describe.each(['table', 'cards'])('the menu of a row in the %s view', (view) => {
  const show = (order: Order) => {
    const actions = { onCancel: vi.fn(), onClose: vi.fn() };
    render(
      <ChakraProvider value={SYSTEM_WITHOUT_THEME}>
        {view === 'table'
          ? <OrdersTableContent orders={[order]} currency="USDT" {...actions} />
          : <OrderCard order={order} currency="USDT" {...actions} />}
      </ChakraProvider>,
    );
    return actions;
  };

  const openTheMenu = async () => {
    const trigger = screen.getByLabelText('trading.orders.options');
    await act(async () => { fireEvent.click(trigger); });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  };

  it('cancels a resting order, and has no Close', async () => {
    const { onCancel } = show(row('9001', 'NEW'));

    await openTheMenu();
    expect(screen.queryByText(CLOSE)).toBeNull();
    fireEvent.click(screen.getByText(CANCEL));

    expect(onCancel.mock.calls).toEqual([['row-1']]);
  });

  it('closes an open trade, and has no Cancel', async () => {
    const { onClose } = show(row(TRADE_ROW_ORDER_ID, 'FILLED'));

    await openTheMenu();
    expect(screen.queryByText(CANCEL)).toBeNull();
    fireEvent.click(screen.getByText(CLOSE));

    expect(onClose.mock.calls).toEqual([['row-1']]);
  });

  it('is not there for a filled order of the exchange', () => {
    show(row('9001', 'FILLED'));

    expect(screen.queryByLabelText('trading.orders.options')).toBeNull();
  });
});
