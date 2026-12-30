import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RotationResult } from '../../dynamic-symbol-rotation';
import { RotationManager } from '../rotation/rotation-manager';
import type { RotationSettings, RotationTarget } from '../rotation/rotation-settings';
import type { ActiveWatcher, RotationManagerDeps } from '../types';

const { executeRotation, loadRotationSettings, prefetchKlines } = vi.hoisted(() => ({
  executeRotation: vi.fn(), loadRotationSettings: vi.fn(), prefetchKlines: vi.fn(),
}));

vi.mock('../../../db', () => ({ db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) } }));
vi.mock('../rotation/rotation-settings', () => ({ loadRotationSettings }));
vi.mock('../../kline-prefetch', () => ({ prefetchKlines }));
vi.mock('../../kline-maintenance', () => ({ getKlineMaintenance: () => ({ forceCheckSymbol: async () => ({ gapsFilled: 0, corruptedFixed: 0 }) }) }));
vi.mock('../../dynamic-symbol-rotation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../dynamic-symbol-rotation')>()),
  getDynamicSymbolRotationService: () => ({ executeRotation }),
}));
vi.mock('../utils', async (importOriginal) => ({ ...(await importOriginal<typeof import('../utils')>()), log: vi.fn() }));

const WALLET = 'wallet-1';
const USER = 'user-1';
const at = (time: string): Date => new Date(`2026-03-10T${time}Z`);

const resultOf = (added: string[] = []): RotationResult => ({
  added, removed: [], kept: [], keptForTheirTrade: [], targetLimit: 5, skippedInsufficientKlines: [], skippedInsufficientCapital: [], skippedTrend: [], timestamp: new Date(),
});

const settingsWith = (changes: Partial<RotationSettings> = {}): RotationSettings => ({
  useDynamicSymbolSelection: true, enableAutoRotation: true, dynamicSymbolRotationInterval: '4h', dynamicSymbolExcluded: null, targetWatcherCount: 5, marketType: 'FUTURES', interval: '1h', ...changes,
});

describe('when the coins rotate', () => {
  let stored: Partial<RotationSettings>;
  let deps: RotationManagerDeps;
  let manager: RotationManager;

  const start = async (changes: Partial<RotationSettings> = {}): Promise<void> => {
    stored = changes;
    vi.setSystemTime(at('05:30:00'));
    await manager.startDynamicRotation(WALLET, USER, settingsWith(changes));
    executeRotation.mockClear();
  };

  const checkAt = async (time: string): Promise<string[]> => {
    vi.setSystemTime(at(time));
    return manager.checkAllRotationsOnce();
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.clearAllMocks();
    executeRotation.mockReset().mockResolvedValue(resultOf());
    prefetchKlines.mockResolvedValue({ success: true });
    loadRotationSettings.mockReset().mockImplementation(async ({ walletId: _walletId, ...target }: RotationTarget) => settingsWith({ ...stored, ...target }));
    deps = { startWatcher: vi.fn(), stopWatcher: vi.fn(), addToProcessingQueue: vi.fn(), getActiveWatchers: () => new Map() };
    manager = new RotationManager(deps);
  });

  afterEach(() => {
    manager.stopAnticipationTimer();
    vi.useRealTimers();
  });

  it('follows the rotation interval, not the candle of the watchers', async () => {
    await start();

    for (const time of ['06:00:05', '07:00:05']) await checkAt(time);
    expect(executeRotation).not.toHaveBeenCalled();

    await checkAt('08:00:05');
    await checkAt('08:59:00');
    expect(executeRotation).toHaveBeenCalledTimes(1);
  });

  it('prepares the rotation minutes before its time, and does not repeat it after', async () => {
    await start();

    vi.setSystemTime(at('06:58:00'));
    await manager.checkAnticipatedRotations();
    vi.setSystemTime(at('07:50:00'));
    await manager.checkAnticipatedRotations();
    expect(executeRotation).not.toHaveBeenCalled();

    vi.setSystemTime(at('07:58:00'));
    await manager.checkAnticipatedRotations();
    await checkAt('08:00:05');
    expect(executeRotation).toHaveBeenCalledTimes(1);
  });

  it('rotates late when its time passed while the computer slept', async () => {
    await start();

    await checkAt('09:20:00');

    expect(executeRotation).toHaveBeenCalledTimes(1);
  });

  it('stops the entries of a coin that left the ranking, and frees them when it returns, with no other change', async () => {
    const coin = { walletId: WALLET, symbol: 'ETHUSDT', interval: '1h', marketType: 'FUTURES', isManual: false } as ActiveWatcher;
    deps.getActiveWatchers = () => new Map([['coin', coin]]);
    await start();

    executeRotation.mockResolvedValueOnce({ ...resultOf(), keptForTheirTrade: ['ETHUSDT'] });
    await checkAt('08:00:05');
    expect(coin.takesNoEntries).toBe(true);

    await checkAt('12:00:05');
    expect(coin.takesNoEntries).toBe(false);
  });

  it('uses the settings stored at the time of the run', async () => {
    await start();
    stored = { dynamicSymbolExcluded: '["DOGEUSDT"]', directionMode: 'short_only', orderBudget: { walletBalance: 250, positionSizePercent: 20 } };

    await checkAt('08:00:05');

    expect(executeRotation).toHaveBeenCalledWith(WALLET, USER, expect.objectContaining({
      excludedSymbols: ['DOGEUSDT'], directionMode: 'short_only', orderBudget: { walletBalance: 250, positionSizePercent: 20 },
    }));
  });

  it('takes a shorter rotation interval without a restart', async () => {
    await start();
    stored = { dynamicSymbolRotationInterval: '1h' };

    await checkAt('06:00:05');
    await checkAt('07:00:05');

    expect(executeRotation).toHaveBeenCalledTimes(2);
  });

  it.each(['enableAutoRotation', 'useDynamicSymbolSelection'] as const)('stops when %s is switched off, and goes on at the next time after it is back on', async (setting) => {
    await start();
    stored = { [setting]: false };
    await checkAt('08:00:05');
    stored = {};
    await checkAt('09:00:05');
    expect(executeRotation).not.toHaveBeenCalled();

    await checkAt('12:00:05');
    expect(executeRotation).toHaveBeenCalledTimes(1);
  });

  it('reads the settings once per hour, not on every check', async () => {
    await start();

    for (const time of ['06:00:05', '06:05:00', '06:30:00']) await checkAt(time);

    expect(loadRotationSettings).toHaveBeenCalledTimes(1);
  });

  it('gives the added coins only to the check that rotated', async () => {
    await start();
    executeRotation.mockResolvedValue(resultOf(['SOLUSDT']));
    vi.setSystemTime(at('08:00:05'));

    const [first, second] = await Promise.all([manager.checkAllRotationsOnce(), manager.checkAllRotationsOnce()]);

    expect(executeRotation).toHaveBeenCalledTimes(1);
    expect(first).toEqual([`${WALLET}-SOLUSDT-1h-FUTURES`]);
    expect(second).toEqual([]);
  });

  it('rotates each wallet once when two checks overlap', async () => {
    await start();
    vi.setSystemTime(at('05:30:00'));
    await manager.startDynamicRotation('wallet-2', USER, settingsWith());
    executeRotation.mockClear();
    vi.setSystemTime(at('08:00:05'));

    await Promise.all([manager.checkAllRotationsOnce(), manager.checkAllRotationsOnce()]);

    expect(executeRotation.mock.calls.map(([walletId]) => walletId).sort()).toEqual([WALLET, 'wallet-2']);
  });

  it('waits for the automatic run before it rotates by hand', async () => {
    await start();
    const finished: string[] = [];
    executeRotation.mockImplementationOnce(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      finished.push('automatic');
      return resultOf();
    }).mockImplementationOnce(async () => {
      finished.push('by hand');
      return resultOf();
    });
    vi.setSystemTime(at('08:00:05'));

    await Promise.all([manager.checkAllRotationsOnce(), manager.triggerManualRotation(WALLET, USER, settingsWith())]);

    expect(finished).toEqual(['automatic', 'by hand']);
  });

  it('answers with no coins when a run fails, and tries again on the next check', async () => {
    await start();
    loadRotationSettings.mockRejectedValueOnce(new Error('The database did not answer'));

    await expect(checkAt('08:00:05')).resolves.toEqual([]);
    await checkAt('08:00:20');

    expect(executeRotation).toHaveBeenCalledTimes(1);
  });

  it('answers with the coins that started when another one fails', async () => {
    await start();
    executeRotation.mockResolvedValue(resultOf(['SOLUSDT', 'XRPUSDT', 'ADAUSDT']));
    prefetchKlines.mockImplementation(async ({ symbol }: { symbol: string }) => {
      if (symbol === 'SOLUSDT') throw new Error('No candles');
      return { success: true };
    });
    vi.mocked(deps.startWatcher).mockRejectedValueOnce(new Error('Stream refused'));

    await expect(checkAt('08:00:05')).resolves.toEqual([`${WALLET}-ADAUSDT-1h-FUTURES`]);
  });

  it('adds nothing when the rotation was stopped during the run', async () => {
    await start();
    executeRotation.mockImplementation(async () => {
      await manager.stopDynamicRotation(WALLET, false);
      return resultOf(['SOLUSDT']);
    });

    await expect(checkAt('08:00:05')).resolves.toEqual([]);

    expect(deps.startWatcher).not.toHaveBeenCalled();
  });

  it.each([
    { interval: '1h', closedNow: true },
    { interval: '1d', closedNow: false },
  ])('lets a new $interval watcher act on the candle that closes with the rotation: $closedNow', async ({ interval, closedNow }) => {
    await start({ interval });
    executeRotation.mockResolvedValue(resultOf(['SOLUSDT']));

    const [watcherId] = await checkAt('08:00:05');

    expect(manager.getRotationPendingWatcher(watcherId!)?.targetCandleClose).toBe(closedNow ? at('08:00:00').getTime() : undefined);
  });

  it('announces the next rotation at the end of the rotation interval, and the one after once it is prepared', async () => {
    await start();
    expect(manager.getNextRotationTime(WALLET)).toEqual(at('08:00:00'));

    vi.setSystemTime(at('07:58:00'));
    await manager.checkAnticipatedRotations();

    expect(manager.getNextRotationTime(WALLET)).toEqual(at('12:00:00'));
  });
});
