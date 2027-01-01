import { TRPCError } from '@trpc/server';
import { RATE_LIMITS } from '../../constants/timing';
import { logSecurityEvent, SecurityEvent } from './audit-logger';

interface RateLimitEntry {
  attempts: number;
  firstAttempt: number;
  blockedUntil: number | null;
}

interface RateLimitConfig {
  maxAttempts: number;
  windowMs: number;
  blockDurationMs: number;
}

const loginAttempts = new Map<string, RateLimitEntry>();
const registerAttempts = new Map<string, RateLimitEntry>();
const passwordResetAttempts = new Map<string, RateLimitEntry>();
const emailVerificationAttempts = new Map<string, RateLimitEntry>();
const twoFactorAttempts = new Map<string, RateLimitEntry>();

const cleanupStore = (store: Map<string, RateLimitEntry>, config: RateLimitConfig) => {
  const now = Date.now();
  for (const [key, entry] of store.entries()) {
    if ((entry.blockedUntil && entry.blockedUntil < now) || now - entry.firstAttempt > config.windowMs) {
      store.delete(key);
    }
  }
};

const RATE_LIMIT_STORES: [Map<string, RateLimitEntry>, RateLimitConfig][] = [
  [loginAttempts, RATE_LIMITS.LOGIN],
  [registerAttempts, RATE_LIMITS.REGISTER],
  [passwordResetAttempts, RATE_LIMITS.PASSWORD_RESET],
  [emailVerificationAttempts, RATE_LIMITS.EMAIL_VERIFICATION],
  [twoFactorAttempts, RATE_LIMITS.TWO_FACTOR],
];

const cleanupInterval = setInterval(
  () => RATE_LIMIT_STORES.forEach(([store, config]) => cleanupStore(store, config)),
  RATE_LIMITS.CLEANUP_INTERVAL_MS
);

cleanupInterval.unref();

const createKey = (ip: string, identifier: string): string => `${ip}:${identifier}`;

const checkRateLimit = (
  store: Map<string, RateLimitEntry>,
  key: string,
  config: RateLimitConfig
): { allowed: boolean; remainingAttempts: number; blockedUntil: number | null } => {
  const now = Date.now();
  const entry = store.get(key);

  if (!entry) {
    return { allowed: true, remainingAttempts: config.maxAttempts, blockedUntil: null };
  }

  if (entry.blockedUntil && entry.blockedUntil > now) {
    return { allowed: false, remainingAttempts: 0, blockedUntil: entry.blockedUntil };
  }

  if (now - entry.firstAttempt > config.windowMs) {
    store.delete(key);
    return { allowed: true, remainingAttempts: config.maxAttempts, blockedUntil: null };
  }

  const remainingAttempts = config.maxAttempts - entry.attempts;
  return { allowed: remainingAttempts > 0, remainingAttempts, blockedUntil: null };
};

interface LoginAttempt {
  store: Map<string, RateLimitEntry>;
  key: string;
  config: RateLimitConfig;
  success: boolean;
}

const recordAttempt = ({ store, key, config, success }: LoginAttempt): void => {
  const now = Date.now();
  const entry = store.get(key);

  if (success) {
    store.delete(key);
    return;
  }

  if (!entry || now - entry.firstAttempt > config.windowMs) {
    store.set(key, {
      attempts: 1,
      firstAttempt: now,
      blockedUntil: null,
    });
    return;
  }

  entry.attempts++;
  if (entry.attempts >= config.maxAttempts) {
    entry.blockedUntil = now + config.blockDurationMs;
  }
};

export const checkLoginRateLimit = (
  ip: string,
  email: string,
  metadata: { userAgent?: string } = {}
): void => {
  const key = createKey(ip, email.toLowerCase());
  const result = checkRateLimit(loginAttempts, key, RATE_LIMITS.LOGIN);

  if (!result.allowed) {
    logSecurityEvent(SecurityEvent.RATE_LIMIT_EXCEEDED, null, {
      ip,
      email,
      userAgent: metadata.userAgent,
      reason: 'login_attempts_exceeded',
      blockedUntil: result.blockedUntil
        ? new Date(result.blockedUntil).toISOString()
        : undefined,
    });

    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many login attempts. Please try again later.',
    });
  }
};

export const recordLoginAttempt = (ip: string, email: string, success: boolean): void => {
  const key = createKey(ip, email.toLowerCase());
  recordAttempt({ store: loginAttempts, key, config: RATE_LIMITS.LOGIN, success });
};

export const checkRegisterRateLimit = (
  ip: string,
  metadata: { userAgent?: string } = {}
): void => {
  const result = checkRateLimit(registerAttempts, ip, RATE_LIMITS.REGISTER);

  if (!result.allowed) {
    logSecurityEvent(SecurityEvent.RATE_LIMIT_EXCEEDED, null, {
      ip,
      userAgent: metadata.userAgent,
      reason: 'register_attempts_exceeded',
      blockedUntil: result.blockedUntil
        ? new Date(result.blockedUntil).toISOString()
        : undefined,
    });

    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many registration attempts. Please try again later.',
    });
  }
};

export const recordRegisterAttempt = (ip: string, success: boolean): void => {
  recordAttempt({ store: registerAttempts, key: ip, config: RATE_LIMITS.REGISTER, success });
};

export const resetLoginAttempts = (ip: string, email: string): void => {
  const key = createKey(ip, email.toLowerCase());
  loginAttempts.delete(key);
};

export const resetRegisterAttempts = (ip: string): void => {
  registerAttempts.delete(ip);
};

export const checkPasswordResetRateLimit = (
  email: string,
  metadata: { userAgent?: string; ip?: string } = {}
): void => {
  const key = email.toLowerCase();
  const result = checkRateLimit(passwordResetAttempts, key, RATE_LIMITS.PASSWORD_RESET);

  if (!result.allowed) {
    logSecurityEvent(SecurityEvent.RATE_LIMIT_EXCEEDED, null, {
      ...metadata,
      email,
      reason: 'password_reset_attempts_exceeded',
    });

    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many password reset attempts. Please try again later.',
    });
  }
};

export const recordPasswordResetAttempt = (email: string, success: boolean): void => {
  const key = email.toLowerCase();
  recordAttempt({ store: passwordResetAttempts, key, config: RATE_LIMITS.PASSWORD_RESET, success });
};

export const checkEmailVerificationRateLimit = (
  email: string,
  metadata: { userAgent?: string; ip?: string } = {}
): void => {
  const key = email.toLowerCase();
  const result = checkRateLimit(emailVerificationAttempts, key, RATE_LIMITS.EMAIL_VERIFICATION);

  if (!result.allowed) {
    logSecurityEvent(SecurityEvent.RATE_LIMIT_EXCEEDED, null, {
      ...metadata,
      email,
      reason: 'email_verification_attempts_exceeded',
    });

    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many verification email requests. Please try again later.',
    });
  }
};

export const recordEmailVerificationAttempt = (email: string, success: boolean): void => {
  const key = email.toLowerCase();
  recordAttempt({ store: emailVerificationAttempts, key, config: RATE_LIMITS.EMAIL_VERIFICATION, success });
};

export const checkTwoFactorRateLimit = (
  userId: string,
  metadata: { userAgent?: string; ip?: string } = {}
): void => {
  const result = checkRateLimit(twoFactorAttempts, userId, RATE_LIMITS.TWO_FACTOR);

  if (!result.allowed) {
    logSecurityEvent(SecurityEvent.RATE_LIMIT_EXCEEDED, null, {
      ...metadata,
      reason: 'two_factor_attempts_exceeded',
    });

    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many verification attempts. Please try again later.',
    });
  }
};

export const recordTwoFactorAttempt = (userId: string, success: boolean): void => {
  recordAttempt({ store: twoFactorAttempts, key: userId, config: RATE_LIMITS.TWO_FACTOR, success });
};
