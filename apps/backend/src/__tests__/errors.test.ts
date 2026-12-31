import { describe, it, expect, vi } from 'vitest';

vi.mock('../services/logger', () => ({
  logger: { error: vi.fn() },
}));

import { serializeError } from '../utils/errors';

describe('serializeError', () => {
  it('should serialize Error instances', () => {
    expect(serializeError(new Error('test error'))).toBe('test error');
  });

  it('should return string values as-is', () => {
    expect(serializeError('plain string error')).toBe('plain string error');
  });

  it('should return "Unknown error" for null', () => {
    expect(serializeError(null)).toBe('Unknown error');
  });

  it('should return "Unknown error" for undefined', () => {
    expect(serializeError(undefined)).toBe('Unknown error');
  });

  it('should serialize Binance-style errors with msg', () => {
    expect(serializeError({ code: -1021, msg: 'Timestamp outside of recvWindow' }))
      .toBe('[-1021] Timestamp outside of recvWindow');
  });

  it('should serialize Binance-style errors with msg but no code', () => {
    expect(serializeError({ msg: 'Some error' })).toBe('[ERR] Some error');
  });

  it('should serialize objects with message property', () => {
    expect(serializeError({ message: 'object message' })).toBe('object message');
  });

  it('should JSON.stringify objects without msg/message', () => {
    expect(serializeError({ foo: 'bar' })).toBe('{"foo":"bar"}');
  });

  it('should handle objects that throw on JSON.stringify', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const result = serializeError(circular);
    expect(result).toBe('[object Object]');
  });

  it('should convert numbers to string', () => {
    expect(serializeError(42)).toBe('42');
  });

  it('should convert booleans to string', () => {
    expect(serializeError(false)).toBe('false');
  });
});
