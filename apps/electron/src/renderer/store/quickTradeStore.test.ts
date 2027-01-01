import { beforeEach, describe, expect, it } from 'vitest';
import { useQuickTradeStore } from './quickTradeStore';

describe('quickTradeStore', () => {
  beforeEach(() => {
    useQuickTradeStore.setState({ sizePercent: 0.1, pendingPrefill: null });
  });

  it('sets and reads sizePercent', () => {
    useQuickTradeStore.getState().setSizePercent(25);
    expect(useQuickTradeStore.getState().sizePercent).toBe(25);
  });

  it('stores a pendingPrefill via prefillFromDrawing', () => {
    useQuickTradeStore.getState().prefillFromDrawing({
      side: 'BUY',
      entryPrice: '50000',
      stopLoss: '49000',
      takeProfit: '52000',
    });
    expect(useQuickTradeStore.getState().pendingPrefill).toEqual({
      side: 'BUY',
      entryPrice: '50000',
      stopLoss: '49000',
      takeProfit: '52000',
    });
  });

  it('has no pending prefill after forgetPrefill', () => {
    useQuickTradeStore.getState().prefillFromDrawing({ side: 'SELL', entryPrice: '50000', stopLoss: '51000', takeProfit: '48000' });
    useQuickTradeStore.getState().forgetPrefill();
    expect(useQuickTradeStore.getState().pendingPrefill).toBeNull();
  });
});
