import type { USDMClient } from 'binance';
import { describe, expect, it } from 'vitest';
import { getAllTradeFeesForPosition } from '../binance-futures-queries';

const trade = (side: 'BUY' | 'SELL', { qty, commission }: { qty: string; commission: string }) => ({
  orderId: side === 'BUY' ? 1 : 2, side, qty, commission, price: '100', realizedPnl: '0', commissionAsset: 'USDT', time: 1,
});

const clientWith = (trades: Array<ReturnType<typeof trade>>): USDMClient =>
  ({ getAccountTrades: async () => trades }) as unknown as USDMClient;

const feesOf = (side: 'LONG' | 'SHORT', trades: Array<ReturnType<typeof trade>>) =>
  getAllTradeFeesForPosition({ client: clientWith(trades), symbol: 'BTCUSDT', side, openedAt: 0 });

describe('fees of a position whose order also changed the side', () => {
  it('leaves to the closed long only its part of the sale that flipped it', async () => {
    const fees = await feesOf('LONG', [trade('BUY', { qty: '3', commission: '0.3' }), trade('SELL', { qty: '5', commission: '0.5' })]);

    expect(fees).toMatchObject({ entryFee: 0.3, exitFee: 0.3 });
  });

  it('leaves to the new short only its part of the sale that opened it', async () => {
    const fees = await feesOf('SHORT', [trade('SELL', { qty: '5', commission: '0.5' }), trade('BUY', { qty: '2', commission: '0.2' })]);

    expect(fees).toMatchObject({ entryFee: 0.2, exitFee: 0.2 });
  });

  it('keeps the whole fee of the exit when only the first of two entries was asked for', async () => {
    const trades = [trade('BUY', { qty: '3', commission: '0.3' }), trade('SELL', { qty: '5', commission: '0.5' })];

    const fees = await getAllTradeFeesForPosition({ client: clientWith(trades), symbol: 'BTCUSDT', side: 'LONG', openedAt: 0, entryOrderId: '1' });

    expect(fees).toMatchObject({ entryFee: 0.3, exitFee: 0.5 });
  });

  it('keeps the whole fees when both sides traded the same quantity', async () => {
    const fees = await feesOf('LONG', [trade('BUY', { qty: '3', commission: '0.3' }), trade('SELL', { qty: '3', commission: '0.4' })]);

    expect(fees).toMatchObject({ entryFee: 0.3, exitFee: 0.4 });
  });
});
