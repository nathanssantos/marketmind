import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { describe, expect, it, vi } from 'vitest';
import {
  createOptimisticEntry,
  submitEntryOrder,
} from '../chartOrderHelpers';

vi.mock('@marketmind/utils', () => ({
  roundTradingPrice: (price: number) => price.toFixed(2),
  roundTradingQty: (qty: number) => qty.toFixed(4),
}));

describe('createOptimisticEntry', () => {
  it('creates an optimistic execution and returns its id', () => {
    const setOptimisticExecutions = vi.fn();
    const orderLoadingMapRef = { current: new Map<string, number>() };
    const markDirty = vi.fn();

    const id = createOptimisticEntry({
      symbol: 'BTCUSDT',
      side: 'LONG',
      price: 50000.123,
      marketType: 'FUTURES',
      quantity: '0.001',
      rowIdsBefore: new Set(),
      setOptimisticExecutions,
      orderLoadingMapRef,
      manager: { markDirty } as unknown as CanvasManager,
    });

    expect(id).toMatch(/^opt-\d+$/);
    expect(setOptimisticExecutions).toHaveBeenCalledOnce();
    expect(orderLoadingMapRef.current.has(id)).toBe(true);
    expect(markDirty).toHaveBeenCalledWith('overlays');
  });

  it('appends to existing executions via the setter callback', () => {
    const setOptimisticExecutions = vi.fn();
    const orderLoadingMapRef = { current: new Map<string, number>() };

    createOptimisticEntry({
      symbol: 'ETHUSDT',
      side: 'SHORT',
      price: 3000,
      marketType: 'SPOT',
      quantity: '1.5',
      rowIdsBefore: new Set(),
      setOptimisticExecutions,
      orderLoadingMapRef,
      manager: null,
    });

    const [addEntry] = setOptimisticExecutions.mock.lastCall!;
    const result = addEntry([]);
    expect(result).toHaveLength(1);
    expect(result[0].symbol).toBe('ETHUSDT');
    expect(result[0].side).toBe('SHORT');
    expect(result[0].status).toBe('pending');
    expect(result[0].marketType).toBe('SPOT');
  });

  it('handles null manager gracefully', () => {
    const setOptimisticExecutions = vi.fn();
    const orderLoadingMapRef = { current: new Map<string, number>() };

    expect(() =>
      createOptimisticEntry({
        symbol: 'BTCUSDT',
        side: 'LONG',
        price: 50000,
        marketType: 'FUTURES',
        quantity: '0.001',
        rowIdsBefore: new Set(),
        setOptimisticExecutions,
        orderLoadingMapRef,
        manager: null,
      }),
    ).not.toThrow();
  });
});

describe('submitEntryOrder', () => {
  it('submits a LIMIT order when BUY price is below market', async () => {
    const addBackendOrder = vi.fn().mockResolvedValue(undefined);

    await submitEntryOrder({
      backendWalletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'BUY',
      price: 49000,
      marketPrice: 50000,
      quantity: '0.1',
      reduceOnly: false,
      marketType: 'FUTURES',
      addBackendOrder,
    });

    expect(addBackendOrder).toHaveBeenCalledWith({
      walletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      price: '49000.00',
      stopPrice: undefined,
      quantity: '0.1',
      reduceOnly: false,
      marketType: 'FUTURES',
    });
  });

  it('submits a STOP_MARKET order when BUY price is above market', async () => {
    const addBackendOrder = vi.fn().mockResolvedValue(undefined);

    await submitEntryOrder({
      backendWalletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'BUY',
      price: 51000,
      marketPrice: 50000,
      quantity: '0.1',
      reduceOnly: false,
      marketType: 'FUTURES',
      addBackendOrder,
    });

    expect(addBackendOrder).toHaveBeenCalledWith({
      walletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'STOP_MARKET',
      price: undefined,
      stopPrice: '51000.00',
      quantity: '0.1',
      reduceOnly: false,
      marketType: 'FUTURES',
    });
  });

  it('submits a STOP_MARKET order when SELL price is below market', async () => {
    const addBackendOrder = vi.fn().mockResolvedValue(undefined);

    await submitEntryOrder({
      backendWalletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'SELL',
      price: 49000,
      marketPrice: 50000,
      quantity: '0.1',
      reduceOnly: true,
      marketType: 'FUTURES',
      addBackendOrder,
    });

    expect(addBackendOrder).toHaveBeenCalledWith({
      walletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'SELL',
      type: 'STOP_MARKET',
      price: undefined,
      stopPrice: '49000.00',
      quantity: '0.1',
      reduceOnly: true,
      marketType: 'FUTURES',
    });
  });

  it('submits a LIMIT order when SELL price is above market', async () => {
    const addBackendOrder = vi.fn().mockResolvedValue(undefined);

    await submitEntryOrder({
      backendWalletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'SELL',
      price: 51000,
      marketPrice: 50000,
      quantity: '0.1',
      reduceOnly: false,
      marketType: 'FUTURES',
      addBackendOrder,
    });

    expect(addBackendOrder).toHaveBeenCalledWith({
      walletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'SELL',
      type: 'LIMIT',
      price: '51000.00',
      stopPrice: undefined,
      quantity: '0.1',
      reduceOnly: false,
      marketType: 'FUTURES',
    });
  });

  it('uses LIMIT when marketPrice is zero', async () => {
    const addBackendOrder = vi.fn().mockResolvedValue(undefined);

    await submitEntryOrder({
      backendWalletId: 'w1',
      symbol: 'BTCUSDT',
      side: 'BUY',
      price: 50000,
      marketPrice: 0,
      quantity: '0.1',
      reduceOnly: false,
      marketType: 'FUTURES',
      addBackendOrder,
    });

    expect(addBackendOrder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'LIMIT' }),
    );
  });
});
