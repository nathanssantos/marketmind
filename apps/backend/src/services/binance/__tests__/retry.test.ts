import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BINANCE_NON_RETRYABLE_ERRORS, BINANCE_RETRYABLE_ERRORS, withRetry, withRetrySafe } from '../retry';

vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
}));

const QUICK = { maxRetries: 2, initialDelayMs: 1, maxDelayMs: 2 };

const failureWith = (message: string, details: object = {}): Error => Object.assign(new Error(message), details);

const failOnceWith = (failure: Error) => vi.fn().mockRejectedValueOnce(failure).mockResolvedValue('ok');

describe('withRetry', () => {
  it('returns the first answer without a second call', async () => {
    const request = vi.fn().mockResolvedValue('ok');

    expect(await withRetry(request, QUICK)).toBe('ok');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a timeout', failureWith('ETIMEDOUT')],
    ['a reset connection', failureWith('ECONNRESET')],
    ['a failed fetch', failureWith('fetch failed')],
    ['a cancelled request', failureWith('aborted', { name: 'AbortError' })],
    ['a passing exchange code behind a vague message', failureWith('request failed', { code: -1021 })],
    ['a passing cause behind a vague message', failureWith('request failed', { cause: 'ECONNRESET' })],
    ['an internal error of the exchange', failureWith('-1001 disconnected')],
    ['a plain timeout message', failureWith('timeout of 30000ms exceeded')],
  ])('tries again after %s', async (_failure, failure) => {
    const request = failOnceWith(failure);

    expect(await withRetry(request, QUICK)).toBe('ok');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['an insufficient balance', failureWith('Insufficient balance')],
    ['an unknown symbol', failureWith('Invalid symbol', { code: -1121 })],
    ['a refused order', failureWith('-2010 rejected')],
    ['a final exchange code behind a vague message', failureWith('failed', { code: -2011 })],
    ['an unknown error', failureWith('some unknown error')],
  ])('gives up at once after %s', async (_failure, failure) => {
    const request = failOnceWith(failure);

    await expect(withRetry(request, QUICK)).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(BINANCE_RETRYABLE_ERRORS)('tries again after "%s"', async (message) => {
    expect(await withRetry(failOnceWith(failureWith(message)), QUICK)).toBe('ok');
  });

  it.each(BINANCE_NON_RETRYABLE_ERRORS)('gives up at once after "%s", even next to a passing error', async (message) => {
    const request = failOnceWith(failureWith(`${message} timeout`));

    await expect(withRetry(request, QUICK)).rejects.toThrow(message);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('gives up with the last error once the retries run out', async () => {
    const request = vi.fn().mockRejectedValue(failureWith('ETIMEDOUT'));

    await expect(withRetry(request, QUICK)).rejects.toThrow('ETIMEDOUT');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('follows the patterns of the caller, the final ones first', async () => {
    const passing = failOnceWith(failureWith('CUSTOM'));
    const final = failOnceWith(failureWith('CUSTOM'));

    expect(await withRetry(passing, { ...QUICK, retryableErrors: ['CUSTOM'] })).toBe('ok');
    await expect(withRetry(final, { ...QUICK, retryableErrors: ['CUSTOM'], nonRetryableErrors: ['CUSTOM'] })).rejects.toThrow('CUSTOM');
  });

  it('turns a thrown value that is no error into one', async () => {
    await expect(withRetry(vi.fn().mockRejectedValue('string error'), QUICK)).rejects.toEqual(new Error('string error'));
  });

  describe('waiting between attempts', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('doubles the wait up to the longest one and reports each retry', async () => {
      const onRetry = vi.fn();
      const failure = failureWith('ETIMEDOUT');
      const request = vi.fn().mockRejectedValueOnce(failure).mockRejectedValueOnce(failure).mockRejectedValueOnce(failure).mockResolvedValue('ok');

      const answer = withRetry(request, { maxRetries: 3, initialDelayMs: 10, maxDelayMs: 35, backoffMultiplier: 2, onRetry });
      await vi.advanceTimersByTimeAsync(9);
      expect(request).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(56);

      expect(await answer).toBe('ok');
      expect(onRetry.mock.calls).toEqual([[1, failure, 10], [2, failure, 20], [3, failure, 35]]);
    });
  });
});

describe('withRetrySafe', () => {
  it('wraps the answer', async () => {
    expect(await withRetrySafe(() => Promise.resolve('data'), QUICK)).toEqual({ success: true, result: 'data' });
  });

  it.each([
    ['a final error', failureWith('Insufficient balance'), 'Insufficient balance'],
    ['an error that outlives the retries', failureWith('ETIMEDOUT'), 'ETIMEDOUT'],
    ['a thrown value that is no error', 'raw string', 'raw string'],
  ])('hands back %s instead of throwing', async (_failure, failure, message) => {
    const request = vi.fn().mockRejectedValue(failure);

    expect(await withRetrySafe(request, QUICK)).toEqual({ success: false, lastError: new Error(message) });
  });
});
