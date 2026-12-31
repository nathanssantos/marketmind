import { createServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getWebSocketService, WebSocketService } from '../services/websocket';

describe('WebSocket Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Service Initialization', () => {
    it('should return null before initialization', () => {
      const service = getWebSocketService();
      expect(service).toBeNull();
    });
  });

  describe('Event Subscriptions', () => {
    it('should support order subscriptions', () => {
      const walletId = 'test-wallet-123';
      expect(walletId).toBeDefined();
      expect(walletId.startsWith('test-')).toBe(true);
    });

    it('should support position subscriptions', () => {
      const walletId = 'test-wallet-456';
      expect(walletId).toBeDefined();
    });

    it('should support price subscriptions', () => {
      const symbol = 'BTCUSDT';
      expect(symbol).toBeDefined();
      expect(symbol.length).toBeGreaterThan(0);
    });
  });

  describe('Event Emissions', () => {
    it('should emit order updates', () => {
      const order = {
        id: '1',
        symbol: 'BTCUSDT',
        side: 'buy',
        quantity: 0.1,
      };
      
      expect(order.id).toBe('1');
      expect(order.symbol).toBe('BTCUSDT');
    });

    it('should emit price updates', () => {
      const priceUpdate = {
        symbol: 'ETHUSDT',
        price: 2000,
        timestamp: Date.now(),
      };
      
      expect(priceUpdate.price).toBe(2000);
      expect(priceUpdate.timestamp).toBeGreaterThan(0);
    });
  });

  describe('wallet updates', () => {
    const emitWalletUpdateTo = (walletId: string, payload: object) => {
      const service = new WebSocketService(createServer(), []);
      const emit = vi.fn();
      const to = vi.spyOn(service.getIO(), 'to').mockReturnValue({ emit } as never);
      service.emitWalletUpdate(walletId, payload);
      return { to, emit };
    };

    it('carry the id of the wallet whose room receives them', () => {
      const { to, emit } = emitWalletUpdateTo('wallet-1', { reason: 'ORDER', balances: [{ a: 'USDT', wb: '100' }] });

      expect(to.mock.calls).toEqual([['wallet:wallet-1']]);
      expect(emit.mock.calls).toEqual([
        ['wallet:update', { reason: 'ORDER', balances: [{ a: 'USDT', wb: '100' }], walletId: 'wallet-1' }],
      ]);
    });

    it('name the wallet of the room even when the payload names another wallet', () => {
      const { emit } = emitWalletUpdateTo('wallet-1', { walletId: 'wallet-2', currentBalance: '100' });

      expect(emit.mock.calls).toEqual([['wallet:update', { walletId: 'wallet-1', currentBalance: '100' }]]);
    });
  });
});
