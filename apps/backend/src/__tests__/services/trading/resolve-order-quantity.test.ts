import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Wallet } from '../../../db/schema';
import { createOrderInput } from '../../../routers/trading/create-order/create-order-input';

const mocks = vi.hoisted(() => ({ calculateQtyFromPercent: vi.fn(), quantityHeldAt: vi.fn() }));

vi.mock('../../../services/trading/order-quantity', () => ({ calculateQtyFromPercent: mocks.calculateQtyFromPercent }));
vi.mock('../../../services/spot/place-spot-order', () => ({ quantityHeldAt: mocks.quantityHeldAt }));

import { withResolvedQuantity } from '../../../routers/trading/create-order/resolve-order-quantity';

const wallet = { id: 'wallet-1', walletType: 'live', marketType: 'FUTURES', exchange: 'BINANCE' } as Wallet;

const requestOf = (fields: Record<string, unknown>) =>
  createOrderInput.parse({ walletId: 'wallet-1', symbol: 'BTCUSDT', side: 'BUY', type: 'STOP_MARKET', percent: 10, ...fields });

describe('withResolvedQuantity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.calculateQtyFromPercent.mockResolvedValue({ quantity: '0.5', leverage: 1, balance: 1000, notional: 100 });
  });

  it.each([
    ['the reference price before any other', { referencePrice: 48000, price: '49000', stopPrice: '50000' }, 48000],
    ['the limit price before the trigger', { price: '49000', stopPrice: '50000' }, 49000],
    ['the trigger when it is the only price', { stopPrice: '50000' }, 50000],
  ])('sizes a percent by %s', async (_case, prices, price) => {
    const order = await withResolvedQuantity(wallet, requestOf(prices));

    expect(order.quantity).toBe('0.5');
    expect(mocks.calculateQtyFromPercent).toHaveBeenCalledWith(expect.objectContaining({ percent: 10, price }));
  });

  it('refuses a percent without any price', async () => {
    await expect(withResolvedQuantity(wallet, requestOf({}))).rejects.toThrow('is required when percent is provided');
    expect(mocks.calculateQtyFromPercent).not.toHaveBeenCalled();
  });

  it('keeps the quantity of the request', async () => {
    const order = await withResolvedQuantity(wallet, requestOf({ percent: undefined, quantity: '0.2' }));

    expect(order.quantity).toBe('0.2');
    expect(mocks.calculateQtyFromPercent).not.toHaveBeenCalled();
  });
});
