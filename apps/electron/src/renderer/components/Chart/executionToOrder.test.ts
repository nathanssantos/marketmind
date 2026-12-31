import { isOrderPending } from '@marketmind/utils';
import { describe, expect, it } from 'vitest';
import { mapExecutionToOrder } from './executionToOrder';
import type { BackendExecution } from './orderLineTypes';

describe('mapExecutionToOrder', () => {
  const baseExec: BackendExecution = {
    id: 'exec-1',
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryPrice: '50000.50',
    quantity: '0.1',
    stopLoss: '48000',
    takeProfit: '55000',
    status: 'open',
    setupType: 'breakout-retest',
  };

  it('maps a LONG open execution to a BUY FILLED order', () => {
    const order = mapExecutionToOrder(baseExec, 'wallet-1');
    expect(order.id).toBe('exec-1');
    expect(order.side).toBe('BUY');
    expect(order.status).toBe('FILLED');
    expect(order.entryPrice).toBe(50000.5);
    expect(order.stopLoss).toBe(48000);
    expect(order.takeProfit).toBe(55000);
    expect(order.isAutoTrade).toBe(true);
    expect(order.walletId).toBe('wallet-1');
    expect(order.orderDirection).toBe('long');
    expect(isOrderPending(order)).toBe(false);
  });

  it('maps a SHORT pending execution to a SELL NEW order', () => {
    const exec: BackendExecution = { ...baseExec, side: 'SHORT', status: 'pending', setupType: null };
    const order = mapExecutionToOrder(exec, 'wallet-2');
    expect(order.side).toBe('SELL');
    expect(order.status).toBe('NEW');
    expect(order.executedQty).toBe('0');
    expect(order.isAutoTrade).toBe(false);
    expect(order.orderDirection).toBe('short');
    expect(isOrderPending(order)).toBe(true);
  });

  it('handles null stopLoss and takeProfit', () => {
    const exec: BackendExecution = { ...baseExec, stopLoss: null, takeProfit: null };
    const order = mapExecutionToOrder(exec, 'wallet-1');
    expect(order.stopLoss).toBeUndefined();
    expect(order.takeProfit).toBeUndefined();
  });

  it('uses entryOrderType when available', () => {
    const exec: BackendExecution = { ...baseExec, entryOrderType: 'STOP_MARKET' };
    const order = mapExecutionToOrder(exec, 'wallet-1');
    expect(order.type).toBe('STOP_MARKET');
  });

  it('defaults to LIMIT type for pending when no entryOrderType', () => {
    const exec: BackendExecution = { ...baseExec, status: 'pending', entryOrderType: undefined };
    const order = mapExecutionToOrder(exec, 'wallet-1');
    expect(order.type).toBe('LIMIT');
  });

  it('defaults to MARKET type for non-pending when no entryOrderType', () => {
    const exec: BackendExecution = { ...baseExec, status: 'open', entryOrderType: undefined };
    const order = mapExecutionToOrder(exec, 'wallet-1');
    expect(order.type).toBe('MARKET');
  });
});
