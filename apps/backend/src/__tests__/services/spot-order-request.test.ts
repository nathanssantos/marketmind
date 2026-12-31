import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Wallet } from '../../db/schema';
import { generateSpotClientOrderId, readSpotSymbolRules, sendSpotExitPair, sendSpotOrder } from '../../services/spot/spot-order-request';

const client = vi.hoisted(() => ({ submitNewOrder: vi.fn(), submitNewOrderList: vi.fn() }));
const filters = vi.hoisted(() => new Map<string, { minNotional: number; minQty: number; stepSize: number; tickSize: number }>());

vi.mock('../../services/binance/binance-client', () => ({ createBinanceClient: () => client }));
vi.mock('../../services/auto-trading/min-notional-filter', () => ({ getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }) }));

const wallet = {} as Wallet;
const SYMBOL = 'TINYUSDT';

describe('requests sent to Binance spot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    filters.set(SYMBOL, { minNotional: 5, minQty: 1, stepSize: 1, tickSize: 0.00000001 });
  });

  it('sends prices below one millionth in plain decimals', async () => {
    client.submitNewOrder.mockResolvedValue({ orderId: 1, status: 'NEW' });
    const { priceAsSent, quantityAsSent } = await readSpotSymbolRules(SYMBOL);

    await sendSpotOrder(wallet, { symbol: SYMBOL, side: 'BUY', type: 'STOP_LOSS_LIMIT', quantity: quantityAsSent(20_000_000), price: priceAsSent(0.00000046), stopPrice: priceAsSent(0.00000045) });

    expect(client.submitNewOrder).toHaveBeenCalledWith(expect.objectContaining({ quantity: '20000000', price: '0.00000046', stopPrice: '0.00000045' }));
  });

  it('sends the levels of the stop and target pair in plain decimals', async () => {
    const clientOrderIds = { stopLoss: generateSpotClientOrderId(), takeProfit: generateSpotClientOrderId() };
    client.submitNewOrderList.mockResolvedValue({ orders: [{ orderId: 1, clientOrderId: clientOrderIds.stopLoss }, { orderId: 2, clientOrderId: clientOrderIds.takeProfit }] });

    const pair = await sendSpotExitPair(wallet, { symbol: SYMBOL, quantity: '20000000', stopLoss: '0.00000044', takeProfit: '0.0000005', clientOrderIds });

    expect(client.submitNewOrderList).toHaveBeenCalledWith(expect.objectContaining({ belowStopPrice: '0.00000044', aboveStopPrice: '0.0000005' }));
    expect(pair).toEqual({ stopLossOrderId: '1', takeProfitOrderId: '2' });
  });

  it('refuses to round for a symbol whose rules are not known', async () => {
    await expect(readSpotSymbolRules('UNKNOWNUSDT')).rejects.toThrow('could not be read');
  });
});
