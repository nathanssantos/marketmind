import { describe, expect, it } from 'vitest';
import { decryptApiKey, encryptApiKey } from '../services/account/encryption';

describe('API key encryption', () => {
  it('gives back the text that was encrypted', () => {
    const encrypted = encryptApiKey('sensitive-api-key-12345');

    expect(encrypted).not.toContain('sensitive-api-key-12345');
    expect(decryptApiKey(encrypted)).toBe('sensitive-api-key-12345');
  });

  it('gives a different result every time for the same text', () => {
    expect(encryptApiKey('api-key')).not.toBe(encryptApiKey('api-key'));
  });

  it('keeps an empty text', () => {
    expect(decryptApiKey(encryptApiKey(''))).toBe('');
  });
});
