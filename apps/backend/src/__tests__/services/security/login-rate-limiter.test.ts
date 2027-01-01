import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  checkLoginRateLimit,
  recordLoginAttempt,
  checkRegisterRateLimit,
  recordRegisterAttempt,
  resetLoginAttempts,
  resetRegisterAttempts,
} from '../../../services/security/login-rate-limiter';
import { TRPCError } from '@trpc/server';

vi.mock('../../../services/security/audit-logger', () => ({
  logSecurityEvent: vi.fn(),
  SecurityEvent: {
    RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  },
}));

describe('Login Rate Limiter', () => {
  const testIp = '192.168.1.100';
  const testEmail = 'test@example.com';

  beforeEach(() => {
    resetLoginAttempts(testIp, testEmail);
    resetLoginAttempts('192.168.1.101', 'other@example.com');
    resetRegisterAttempts(testIp);
    resetRegisterAttempts('192.168.1.101');
    resetRegisterAttempts('new-ip');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('checkLoginRateLimit', () => {
    it('should allow first login attempt', () => {
      expect(() => checkLoginRateLimit(testIp, testEmail)).not.toThrow();
    });

    it('should allow up to 5 failed attempts', () => {
      for (let i = 0; i < 4; i++) {
        checkLoginRateLimit(testIp, testEmail);
        recordLoginAttempt(testIp, testEmail, false);
      }

      expect(() => checkLoginRateLimit(testIp, testEmail)).not.toThrow();
    });

    it('should block after 5 failed attempts', () => {
      for (let i = 0; i < 5; i++) {
        checkLoginRateLimit(testIp, testEmail);
        recordLoginAttempt(testIp, testEmail, false);
      }

      expect(() => checkLoginRateLimit(testIp, testEmail)).toThrow(TRPCError);
    });

    it('should throw TRPCError with TOO_MANY_REQUESTS code', () => {
      for (let i = 0; i < 5; i++) {
        checkLoginRateLimit(testIp, testEmail);
        recordLoginAttempt(testIp, testEmail, false);
      }

      try {
        checkLoginRateLimit(testIp, testEmail);
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(TRPCError);
        expect((error as TRPCError).code).toBe('TOO_MANY_REQUESTS');
      }
    });

    it('should track attempts separately per IP+email combination', () => {
      for (let i = 0; i < 4; i++) {
        recordLoginAttempt(testIp, testEmail, false);
      }

      expect(() =>
        checkLoginRateLimit('192.168.1.101', testEmail)
      ).not.toThrow();
      expect(() =>
        checkLoginRateLimit(testIp, 'other@example.com')
      ).not.toThrow();
    });

    it('should be case-insensitive for email', () => {
      for (let i = 0; i < 5; i++) {
        recordLoginAttempt(testIp, 'Test@Example.com', false);
      }

      expect(() =>
        checkLoginRateLimit(testIp, 'test@example.com')
      ).toThrow(TRPCError);
    });
  });

  describe('checkRegisterRateLimit', () => {
    it('should allow first registration attempt', () => {
      expect(() => checkRegisterRateLimit('new-ip')).not.toThrow();
    });

    it('should allow up to 3 registration attempts', () => {
      for (let i = 0; i < 2; i++) {
        checkRegisterRateLimit(testIp);
        recordRegisterAttempt(testIp, false);
      }

      expect(() => checkRegisterRateLimit(testIp)).not.toThrow();
    });

    it('should block after 3 failed registration attempts', () => {
      for (let i = 0; i < 3; i++) {
        checkRegisterRateLimit(testIp);
        recordRegisterAttempt(testIp, false);
      }

      expect(() => checkRegisterRateLimit(testIp)).toThrow(TRPCError);
    });

    it('should track attempts per IP only', () => {
      for (let i = 0; i < 2; i++) {
        recordRegisterAttempt(testIp, false);
      }

      expect(() => checkRegisterRateLimit('192.168.1.101')).not.toThrow();
    });
  });

  describe('recordRegisterAttempt', () => {
    it('should clear attempts on successful registration', () => {
      for (let i = 0; i < 2; i++) {
        recordRegisterAttempt(testIp, false);
      }

      recordRegisterAttempt(testIp, true);

      expect(() => checkRegisterRateLimit(testIp)).not.toThrow();
    });
  });
});
