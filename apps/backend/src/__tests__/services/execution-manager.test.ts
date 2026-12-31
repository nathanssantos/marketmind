import { describe, expect, it, vi } from 'vitest';
import { detectExitReason, isClosingSide } from '../../services/executions/execution-manager';

vi.mock('../../services/protection/protection-orders', () => ({
  cancelProtectionOrder: vi.fn().mockResolvedValue(true),
}));

describe('Execution Manager', () => {

  describe('detectExitReason', () => {
    describe('LONG positions', () => {
      it('should detect STOP_LOSS when exit price is below entry price', () => {
        const result = detectExitReason('LONG', 50000, 48000);
        expect(result).toBe('STOP_LOSS');
      });

      it('should detect TAKE_PROFIT when exit price is above entry price', () => {
        const result = detectExitReason('LONG', 50000, 52000);
        expect(result).toBe('TAKE_PROFIT');
      });

      it('should detect TAKE_PROFIT when exit price equals entry price', () => {
        const result = detectExitReason('LONG', 50000, 50000);
        expect(result).toBe('TAKE_PROFIT');
      });
    });

    describe('SHORT positions', () => {
      it('should detect STOP_LOSS when exit price is above entry price', () => {
        const result = detectExitReason('SHORT', 50000, 52000);
        expect(result).toBe('STOP_LOSS');
      });

      it('should detect TAKE_PROFIT when exit price is below entry price', () => {
        const result = detectExitReason('SHORT', 50000, 48000);
        expect(result).toBe('TAKE_PROFIT');
      });

      it('should detect TAKE_PROFIT when exit price equals entry price', () => {
        const result = detectExitReason('SHORT', 50000, 50000);
        expect(result).toBe('TAKE_PROFIT');
      });
    });
  });

  describe('isClosingSide', () => {
    it('should return true for LONG position with SELL order', () => {
      expect(isClosingSide('LONG', 'SELL')).toBe(true);
    });

    it('should return false for LONG position with BUY order', () => {
      expect(isClosingSide('LONG', 'BUY')).toBe(false);
    });

    it('should return true for SHORT position with BUY order', () => {
      expect(isClosingSide('SHORT', 'BUY')).toBe(true);
    });

    it('should return false for SHORT position with SELL order', () => {
      expect(isClosingSide('SHORT', 'SELL')).toBe(false);
    });
  });
});
