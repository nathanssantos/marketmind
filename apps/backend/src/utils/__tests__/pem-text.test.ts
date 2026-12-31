import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { restorePemLineBreaks } from '../pem-text';

const ED25519_KEY = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const RSA_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

describe('restorePemLineBreaks', () => {
  it.each([
    ['removed', ''],
    ['turned into spaces', ' '],
    ['written the Windows way', '\r\n'],
    ['kept', '\n'],
  ])('gives back a key that can sign when its line breaks were %s', (_change, separator) => {
    for (const key of [ED25519_KEY, RSA_KEY]) {
      const restored = restorePemLineBreaks(key.replace(/\n/g, separator));

      expect(restored).toBe(key);
      expect(() => createPrivateKey(restored)).not.toThrow();
    }
  });

  it('leaves an ordinary API secret as it is', () => {
    expect(restorePemLineBreaks('aB3dE5fG7hJ9')).toBe('aB3dE5fG7hJ9');
  });
});
