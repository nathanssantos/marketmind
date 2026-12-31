import { describe, it, expect, beforeEach, vi } from 'vitest';
import { IBPriceStream } from '../../exchange/interactive-brokers/price-stream';

describe('IB Price Stream', () => {
  describe('Initialization', () => {
    it('should create price stream instance', () => {
      const stream = new IBPriceStream();

      expect(stream.exchangeId).toBe('INTERACTIVE_BROKERS');
    });
  });

  describe('Subscription Management', () => {
    let stream: IBPriceStream;

    beforeEach(() => {
      stream = new IBPriceStream();
    });

    it('should start and stop without subscriptions', () => {
      expect(() => {
        stream.start();
        stream.stop();
      }).not.toThrow();
    });

    it('should check subscription status', () => {
      expect(stream.isSubscribed('AAPL')).toBe(false);
    });
  });

  describe('Handler Management', () => {
    let stream: IBPriceStream;

    beforeEach(() => {
      stream = new IBPriceStream();
    });

    it('should accept price update handler', () => {
      expect(() => stream.onPriceUpdate(vi.fn())).not.toThrow();
    });
  });
});
