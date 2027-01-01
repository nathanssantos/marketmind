import type { Order } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { filledAtOf, formatResult, isClosedTrade, listOrders, resultOfTrade } from './orderHelpers';

const OPENED_AT = '2026-12-27T21:22:23.000Z';
const CLOSED_AT = '2026-12-30T22:20:18.000Z';

const storedTrade = {
  id: 'trade', walletId: 'w1', symbol: 'BTCUSDT', side: 'SHORT' as const, status: 'closed', quantity: '0.035', entryPrice: '49258.46', exitPrice: '49655.3',
  entryOrderId: '1', entryOrderType: 'LIMIT', stopLoss: null, takeProfit: null, pnl: '11.7718', pnlPercent: '3.41', fees: '1.2577', entryFee: '0.389', exitFee: '0.8687',
  commissionAsset: 'USDT', accumulatedFunding: '-0.86', openedAt: OPENED_AT, createdAt: OPENED_AT, closedAt: CLOSED_AT, setupType: null, marketType: 'FUTURES' as const,
};

const rowOf = (changes: Partial<typeof storedTrade> | { status: string }): Order => listOrders([], [{ ...storedTrade, ...changes }])[0]!;

describe('the result of a closed trade in the orders list', () => {
  it('splits the stored result into gross, fees and funding, whatever the side', () => {
    const result = resultOfTrade(rowOf({}))!;
    expect(result.gross).toBeCloseTo(13.8895);
    expect(result).toMatchObject({ fees: -1.2577, funding: -0.86, net: 11.7718 });
    expect(result.gross + result.fees + result.funding).toBeCloseTo(result.net);
  });

  it('carries the exit price and the fees to every list', () => {
    expect(rowOf({})).toMatchObject({ exitPrice: 49655.3, totalFees: '1.2577', entryFee: '0.389', exitFee: '0.8687' });
    expect(isClosedTrade(rowOf({}))).toBe(true);
  });

  it('shows the sign of the amount and of the percent on their own', () => {
    expect(formatResult(rowOf({}))).toBe('+11.77 (+3.41%)');
    expect(formatResult(rowOf({ pnl: '-4.2656', pnlPercent: '-4.75' }))).toBe('-4.27 (-4.75%)');
  });

  it('has no fill time while the order waits or after it is cancelled', () => {
    expect(filledAtOf(rowOf({}))).toBe(new Date(OPENED_AT).getTime());
    expect(filledAtOf(rowOf({ status: 'pending' }))).toBeUndefined();
    expect(filledAtOf(rowOf({ status: 'cancelled' }))).toBeUndefined();
  });
});
