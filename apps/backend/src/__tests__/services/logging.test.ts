import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConsoleLog } from '../../services/logging/console-log';
import { DailyLogFile } from '../../services/logging/daily-log-file';
import { createLogDestination } from '../../services/logging/log-destination';
import { sanitizeLogFields } from '../../services/logging/sanitize';

const START = Date.UTC(2026, 11, 28, 12, 0, 0);
const DAY_MS = 86_400_000;

const refusedKeyError = {
  code: -2015,
  message: 'Invalid API-key, IP, or permissions for action',
  headers: { 'content-type': 'application/json', 'x-mbx-used-weight-1m': '108' },
  requestUrl: 'https://fapi.binance.com/fapi/v3/positionRisk?timestamp=1&signature=abc123def',
  requestOptions: { recvWindow: 5000 },
};

const createHarness = (consoleLevel = 'info') => {
  const fileLines: string[] = [];
  const consoleLines: string[] = [];
  let now = START;
  const consoleLog = new ConsoleLog({ write: (line) => consoleLines.push(line), useColors: false, now: () => now });
  const logger = pino(
    { level: 'debug', formatters: { level: (label) => ({ level: label }), log: sanitizeLogFields } },
    createLogDestination({ file: { write: (line) => void fileLines.push(line) }, console: consoleLog, consoleLevel }),
  );
  return { logger, consoleLog, fileLines, consoleLines, advance: (ms: number) => { now += ms; } };
};

describe('log secrets', () => {
  it('never lets a key, a signature, a listen key or a session token through', () => {
    const { logger, fileLines, consoleLines } = createHarness();
    const requestError = Object.assign(new Error('socket hang up'), {
      config: { headers: { 'X-MBX-APIKEY': 'LEAKkey' }, url: 'https://x/y?signature=LEAKsig&a=1' },
    });
    logger.error({ error: requestError }, 'request failed');
    logger.warn({ apiKey: 'LEAKa', apiSecret: 'LEAKb', listenKey: 'LEAKc', sessionId: 'LEAKd', token: 'LEAKe' }, 'fields');
    logger.warn(`failed on https://x/y?listenKey=LEAKf&signature=LEAKg`);
    logger.warn(`closed wss://fstream.binance.com/ws/${'LEAK'.repeat(16)}`);

    expect(fileLines).toHaveLength(4);
    expect([...fileLines, ...consoleLines].join('')).not.toContain('LEAK');
    expect(fileLines[0]).toContain('a=1');
  });

  it('keeps ordinary fields whose names only resemble a secret', () => {
    const fields = { tokens: 12, keyLevel: 'support', orderId: '4000001', symbol: 'BTCUSDT' };
    expect(sanitizeLogFields(fields)).toEqual(fields);
  });

  it('survives circular values, sockets and unreadable fields', () => {
    const circular: Record<string, unknown> = { name: 'a' };
    circular['self'] = circular;
    class Socket {}
    expect(sanitizeLogFields({ circular, socket: new Socket() })).toEqual({
      circular: { name: 'a', self: '[Circular]' },
      socket: '[Socket]',
    });
    const unreadable = Object.defineProperty({}, 'x', { enumerable: true, get: () => { throw new Error('no'); } });
    expect(sanitizeLogFields(unreadable)).toHaveProperty('logError');
  });
});

describe('what goes to the file and to the console', () => {
  it('keeps the whole error in the file and prints a single short line', () => {
    const { logger, fileLines, consoleLines } = createHarness();
    logger.error({ error: refusedKeyError, walletId: 'w1' }, 'Failed to get futures positions');

    expect(JSON.parse(fileLines[0]!)).toMatchObject({
      error: { code: -2015, headers: refusedKeyError.headers, requestOptions: { recvWindow: 5000 } },
    });
    expect(consoleLines).toHaveLength(1);
    expect(consoleLines[0]!.trimEnd()).not.toContain('\n');
    expect(consoleLines[0]).toContain(
      'Failed to get futures positions: Invalid API-key, IP, or permissions for action (-2015) walletId=w1',
    );
    expect(consoleLines[0]).not.toContain('cloudfront');
  });

  it('writes debug to the file only', () => {
    const { logger, fileLines, consoleLines } = createHarness();
    logger.debug('detail');
    expect(fileLines).toHaveLength(1);
    expect(consoleLines).toHaveLength(0);
  });

  it('shows the cause of a wrapped error before its own message', () => {
    const { logger, consoleLines } = createHarness();
    logger.error({ error: new Error('Failed query', { cause: new Error('connection reset') }) }, 'Save failed');
    expect(consoleLines[0]).toContain('Save failed: connection reset | Failed query');
  });
});

describe('database errors on the console', () => {
  it('names the operation and leaves the query to the file', () => {
    const { logger, fileLines, consoleLines } = createHarness();
    logger.error({ error: 'connection reset | Failed query: select "id" from "orders"' }, 'Read failed');
    expect(consoleLines[0]).toContain('Read failed: connection reset | Failed query: select (full query in the log file)');
    expect(fileLines[0]).toContain('orders');
  });
});

describe('repeated messages on the console', () => {
  it('prints the first one, counts the rest and still records all of them in the file', () => {
    const { logger, consoleLog, fileLines, consoleLines, advance } = createHarness();
    for (let i = 0; i < 20; i += 1) {
      logger.error({ error: refusedKeyError }, 'Failed to get futures positions');
      advance(3000);
    }
    expect(consoleLines).toHaveLength(1);
    advance(1000);
    consoleLog.flushFinished();
    expect(consoleLines).toHaveLength(2);
    expect(consoleLines[1]).toContain('19 more in 1 min');
    expect(fileLines).toHaveLength(20);
  });

  it('shows a message again at once after it had stopped', () => {
    const { logger, consoleLog, consoleLines, advance } = createHarness();
    logger.warn('Stream silent');
    advance(61_000);
    consoleLog.flushFinished();
    logger.warn('Stream silent');
    expect(consoleLines).toHaveLength(2);
    expect(consoleLines[1]).not.toContain('more');
  });

  it('never hides an event of another order, symbol, price or reason', () => {
    const { logger, consoleLines } = createHarness();
    logger.info({ orderId: '1', price: 10 }, 'Order filled');
    logger.info({ orderId: '2', price: 10 }, 'Order filled');
    logger.info({ orderId: '2', price: 11 }, 'Order filled');
    logger.error({ orderId: '2', error: 'Margin is insufficient' }, 'Order refused');
    logger.error({ orderId: '3', error: 'Margin is insufficient' }, 'Order refused');
    logger.error({ orderId: '3', error: 'Price out of range' }, 'Order refused');
    expect(consoleLines).toHaveLength(6);
  });
});

describe('daily log file', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-logs-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const openFile = (now: () => number, maxBytes = 1000) =>
    new DailyLogFile({ dir, baseName: 'app', maxBytes, retentionDays: 30, now });

  it('starts another file on the next UTC day and when the file is full', () => {
    let now = START;
    const file = openFile(() => now, 12);
    file.write('12345678\n');
    file.write('abcdefgh\n');
    now += DAY_MS;
    file.write('next\n');
    file.close();
    expect(fs.readdirSync(dir).sort()).toEqual(['app-2026-12-28.2.log', 'app-2026-12-28.log', 'app-2026-12-29.log']);
    expect(fs.readFileSync(path.join(dir, 'app-2026-12-28.2.log'), 'utf8')).toBe('abcdefgh\n');
  });

  it('continues the same file after a restart', () => {
    for (const line of ['one\n', 'two\n']) {
      const file = openFile(() => START);
      file.write(line);
      file.close();
    }
    expect(fs.readFileSync(path.join(dir, 'app-2026-12-28.log'), 'utf8')).toBe('one\ntwo\n');
  });

  it('removes only its own expired files', () => {
    for (const name of ['app-2026-11-01.log', 'app-2026-12-20.log', 'error.log', 'trading-engine.log', '2026-11-01.log'])
      {fs.writeFileSync(path.join(dir, name), 'x');}
    const file = openFile(() => START);
    file.write('line\n');
    file.close();
    expect(fs.readdirSync(dir).sort()).toEqual([
      '2026-11-01.log', 'app-2026-12-20.log', 'app-2026-12-28.log', 'error.log', 'trading-engine.log',
    ]);
  });

  it('is readable by its owner only', () => {
    const file = openFile(() => START);
    file.write('line\n');
    file.close();
    expect(fs.statSync(path.join(dir, 'app-2026-12-28.log')).mode & 0o077).toBe(0);
  });
});
