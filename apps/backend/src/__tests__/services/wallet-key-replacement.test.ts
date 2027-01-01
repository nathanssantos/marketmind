import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPublicKey, verify } from 'node:crypto';
import { MainClient, USDMClient } from 'binance';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptApiKey, encryptApiKey } from '../../services/account/encryption';
import { redactText } from '../../logging/sanitize';
import {
  generateOwnKeyPair,
  KEY_REFUSALS,
  listKeyRefusals,
  readKeyReport,
  type KeyReport,
} from '../../services/wallets/wallet-key-replacement';

const report = (changes: Partial<KeyReport> = {}): KeyReport => ({
  accountId: 1,
  isAddressRestricted: false,
  canTradeFutures: true,
  canWithdraw: false,
  openPositions: [],
  ...changes,
});

const readBody = async (request: IncomingMessage): Promise<string> => {
  let body = '';
  for await (const chunk of request) body += String(chunk);
  return body;
};

describe('own key signing', () => {
  let server: Server;
  let baseUrl: string;
  const received: string[] = [];

  beforeEach(async () => {
    received.length = 0;
    server = createServer((request, response) => {
      void readBody(request).then((body) => {
        received.push([request.url?.split('?')[1], body].filter(Boolean).join('&'));
        response.setHeader('content-type', 'application/json').end('{}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const isSignedBy = (publicKey: string, request: string): boolean => {
    const [payload, signature] = request.split(/&signature=/);
    return verify(
      null,
      Buffer.from(payload ?? ''),
      createPublicKey(publicKey),
      Buffer.from(decodeURIComponent(signature ?? ''), 'base64'),
    );
  };

  it.each([
    ['as saved in the file', (pem: string) => pem],
    ['pasted into a one-line field', (pem: string) => pem.replace(/\n/g, '')],
  ])('signs reads and orders with a private key %s, after being stored encrypted', async (_label, transform) => {
    const { publicKey, privateKey } = generateOwnKeyPair();
    const stored = decryptApiKey(encryptApiKey(transform(privateKey)));
    const options = { api_key: 'key', api_secret: stored, baseUrl, disableTimeSync: true };

    const futures = new USDMClient(options);
    await futures.getAccountInformationV3();
    await futures.submitNewOrder({ symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: 1 });
    await new MainClient(options).getApiKeyPermissions();

    expect(received).toHaveLength(3);
    expect(received.map((request) => isSignedBy(publicKey, request))).toEqual([true, true, true]);
    expect(isSignedBy(generateOwnKeyPair().publicKey, received[0] ?? '')).toBe(false);
  });
});

describe('key report', () => {
  it('reads the account, the permissions and only the positions that are open', async () => {
    const answer = await readKeyReport({
      spot: {
        getApiKeyPermissions: vi.fn().mockResolvedValue({ ipRestrict: false, enableFutures: true, enableWithdrawals: false }),
        getAccountInformation: vi.fn().mockResolvedValue({ uid: 7 }),
      },
      futures: {
        getAccountInformationV3: vi.fn().mockResolvedValue({
          positions: [
            { symbol: 'BTCUSDT', positionAmt: '0.035' },
            { symbol: 'ETHUSDT', positionAmt: '0.000' },
          ],
        }),
      },
    });

    expect(answer).toEqual(report({ accountId: 7, openPositions: ['BTCUSDT 0.035'] }));
  });

  it('accepts a key of the same account that trades futures and cannot withdraw', () => {
    expect(listKeyRefusals({ current: report({ isAddressRestricted: true }), next: report() })).toEqual([]);
  });

  it.each([
    [{ accountId: 2 }, KEY_REFUSALS.OTHER_ACCOUNT],
    [{ canTradeFutures: false }, KEY_REFUSALS.CANNOT_TRADE_FUTURES],
    [{ canWithdraw: true }, KEY_REFUSALS.CAN_WITHDRAW],
  ])('refuses a key with %o', (changes, refusal) => {
    expect(listKeyRefusals({ current: report(), next: report(changes) })).toEqual([refusal]);
  });
});

describe('private key in the logs', () => {
  it.each([
    ['complete', '-----BEGIN PRIVATE KEY-----\nMC4CAQ+LEAK/LEAK\n-----END PRIVATE KEY-----'],
    ['on one line', '-----BEGIN PRIVATE KEY-----MC4CAQ+LEAK/LEAK-----END PRIVATE KEY-----'],
    ['cut before its end', '-----BEGIN RSA PRIVATE KEY-----\nMC4CAQ+LEAK/LEAK'],
  ])('is hidden when it is %s', (_label, pem) => {
    expect(redactText(`failed with ${pem}`)).toBe('failed with [redacted]');
  });
});
