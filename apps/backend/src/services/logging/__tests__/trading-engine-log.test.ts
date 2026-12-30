import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('trading engine log', () => {
  let folder: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'trading-engine-log-'));
    vi.stubEnv('MM_DATA_DIR', path.join(folder, 'data'));
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('creates the folder and keeps the lines in order', async () => {
    const { appendToTradingEngineLog } = await import('../trading-engine-log');
    appendToTradingEngineLog('first\n');
    appendToTradingEngineLog('second\n');

    const file = path.join(folder, 'data', 'logs', 'trading-engine.log');
    await vi.waitFor(() => expect(fs.readFileSync(file, 'utf8')).toBe('first\nsecond\n'));
  });
});
