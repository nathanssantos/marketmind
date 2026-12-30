import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '@marketmind/types';
import { usePriceStore } from '@renderer/store/priceStore';
import type { ClosableTrade } from './useOrderRowActions';

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => toast }));

import { useOrderRowActions } from './useOrderRowActions';

const trade = (id: string, marketType: 'FUTURES' | 'SPOT' = 'FUTURES'): ClosableTrade => ({
  id, symbol: 'BTCUSDT', side: 'LONG', status: 'open', marketType, entryPrice: '50000', quantity: '0.01',
});

const restingOrder = { id: 'order-1', orderId: '9001', symbol: 'BTCUSDT', status: 'NEW' } as Order;

const NOT_CONFIRMED = 'Not every cancel was confirmed. Orders that may still be open on Binance: 1.';

const sendCancel = vi.fn();
const sendClose = vi.fn();

const renderActions = (walletType: string, tradeExecutions = [trade('trade-1')], marketType: 'FUTURES' | 'SPOT' = 'FUTURES') =>
  renderHook(() => useOrderRowActions({
    orders: [restingOrder],
    tradeExecutions,
    wallet: { id: 'w1', walletType, exchange: 'BINANCE', marketType },
    sendCancel,
    sendClose,
  })).result;

describe('useOrderRowActions', () => {
  beforeEach(() => {
    toast.success.mockClear();
    toast.error.mockClear();
    sendCancel.mockReset().mockResolvedValue({ status: 'CANCELED' });
    sendClose.mockReset().mockResolvedValue(undefined);
    usePriceStore.setState({ prices: { BTCUSDT: { price: 50500, timestamp: 0, source: 'websocket' } } });
  });

  it.each([
    ['live', 'SPOT'],
    ['paper', 'SPOT'],
    ['live', 'FUTURES'],
    ['paper', 'FUTURES'],
  ] as const)('cancels the order on a %s %s wallet and says so', async (walletType, marketType) => {
    const actions = renderActions(walletType, [], marketType);

    await act(async () => actions.current.cancelOrder('order-1'));

    expect(sendCancel.mock.calls).toEqual([[{ walletId: 'w1', symbol: 'BTCUSDT', orderId: '9001', marketType }]]);
    expect(toast.success.mock.calls).toEqual([['trading.order.cancelSuccess']]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 'EXECUTED' }, 'trading.order.entryAlreadyTriggered'],
    [{ status: 'NOT_CONFIRMED', reason: NOT_CONFIRMED }, NOT_CONFIRMED],
  ])('says that the order was not cancelled when the answer is %o', async (answer, reason) => {
    sendCancel.mockResolvedValue(answer);
    const actions = renderActions('live');

    await act(async () => actions.current.cancelOrder('order-1'));

    expect(toast.error.mock.calls).toEqual([['trading.order.cancelFailed', reason]]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('shows the reason of a refused cancel', async () => {
    sendCancel.mockRejectedValue(new Error('Unknown order sent.'));
    const actions = renderActions('live');

    await act(async () => actions.current.cancelOrder('order-1'));

    expect(toast.error.mock.calls).toEqual([['trading.order.cancelFailed', 'Unknown order sent.']]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    ['live', 'FUTURES'],
    ['live', 'SPOT'],
    ['paper', 'FUTURES'],
  ] as const)('asks with the last price, then closes a %s %s trade at it', async (walletType, marketType) => {
    const actions = renderActions(walletType, [trade('trade-1', marketType)]);

    act(() => actions.current.requestClose('trade-1'));
    expect(actions.current.closeDialog.request?.currentPrice).toBe(50500);
    expect(sendClose).not.toHaveBeenCalled();
    await act(async () => actions.current.closeDialog.onConfirm());

    expect(sendClose.mock.calls).toEqual([['trade-1', '50500']]);
    expect(actions.current.closeDialog.request).toBeNull();
  });

  it('closes nothing when the confirmation is cancelled', () => {
    const actions = renderActions('live');

    act(() => actions.current.requestClose('trade-1'));
    act(() => actions.current.closeDialog.onClose());

    expect(actions.current.closeDialog.request).toBeNull();
    expect(sendClose).not.toHaveBeenCalled();
  });

  it('sends one close for two clicks without a render between them', () => {
    sendClose.mockReturnValue(new Promise(() => {}));
    const actions = renderActions('live');

    act(() => actions.current.requestClose('trade-1'));
    act(() => {
      actions.current.closeDialog.onConfirm();
      actions.current.closeDialog.onConfirm();
    });

    expect(sendClose).toHaveBeenCalledTimes(1);
  });

  it('can close again after a refused close', async () => {
    sendClose.mockRejectedValueOnce(new Error('Too many requests'));
    const actions = renderActions('live');

    act(() => actions.current.requestClose('trade-1'));
    act(() => actions.current.closeDialog.onConfirm());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('trading.order.closeFailed', 'Too many requests'));
    act(() => actions.current.requestClose('trade-1'));
    await act(async () => actions.current.closeDialog.onConfirm());

    expect(sendClose).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['live', 2],
    ['paper', 1],
  ])('counts the entries of the side that a %s close takes', (walletType, entriesToClose) => {
    const actions = renderActions(walletType, [trade('trade-1'), trade('trade-2')]);

    act(() => actions.current.requestClose('trade-1'));

    expect(actions.current.closeDialog.entriesToClose).toBe(entriesToClose);
  });

  it.each([
    ['no price for a paper trade, so the backend refuses it', 'paper', ''],
    ['the entry price for a live trade, as before', 'live', '50000'],
  ])('without a last price shows none and sends %s', async (_name, walletType, exitPrice) => {
    usePriceStore.setState({ prices: {} });
    const actions = renderActions(walletType);

    act(() => actions.current.requestClose('trade-1'));
    expect(actions.current.closeDialog.request?.currentPrice).toBeNull();
    await act(async () => actions.current.closeDialog.onConfirm());

    expect(sendClose.mock.calls).toEqual([['trade-1', exitPrice]]);
  });
});
