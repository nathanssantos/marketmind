import type { MarketType } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import {
  AUTO_TRADING_ROTATION,
  AUTO_TRADING_TIMING,
  TIME_MS,
} from '../../../constants';
import { db } from '../../../db';
import { activeWatchers as activeWatchersTable } from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { getIntervalMs } from '../../../utils/interval-ms';
import {
  getDynamicSymbolRotationService,
  type RotationConfig,
  type RotationResult,
} from '../dynamic-symbol-rotation';
import type { RotationManagerDeps, RotationPendingWatcher, WalletRotationState } from '../types';
import { getRotationStateKey } from '../types';
import { log, getCandleCloseTime, getRotationAnticipationMs } from '../utils';
import {
  applyRotation,
  applyRotationWithQueue,
  buildRotationConfig,
  restoreRotationStates as restoreRotationStatesImpl,
} from './rotation-executor';
import { loadRotationSettings, type RotationSettings, type SymbolSelectionSettings } from './rotation-settings';

const MIN_ROTATION_PREPARATION_TIME_MS = AUTO_TRADING_ROTATION.MIN_PREPARATION_TIME_MS;
const SHORTEST_ROTATION_INTERVAL: RotationSettings['dynamicSymbolRotationInterval'] = '1h';

const walletIdOf = (rotationStateKey: string): string => rotationStateKey.slice(0, rotationStateKey.indexOf(':'));

const getLastCloseUntil = (interval: string, timestamp: number): number =>
  getCandleCloseTime(interval, timestamp) - getIntervalMs(interval);

const getNextRotationOf = ({ rotationInterval, lastRotationAt }: WalletRotationState): Date => {
  const nextClose = getCandleCloseTime(rotationInterval);
  return new Date(nextClose > lastRotationAt ? nextClose : nextClose + getIntervalMs(rotationInterval));
};

interface RotationWithQueue {
  walletId: string;
  userId: string;
  result: RotationResult;
  interval: string;
  profileId?: string;
  marketType?: MarketType;
  targetCandleClose?: number;
}

interface RotationRun {
  walletId: string;
  userId: string;
  result: RotationResult;
  interval: string;
  profileId?: string;
  marketType?: MarketType;
}

export class RotationManager {
  private rotationStates = new Map<string, WalletRotationState>();
  private runningRotations = new Map<string, Promise<unknown>>();
  private rotationPendingWatchers = new Map<string, RotationPendingWatcher>();
  private recentlyRotatedWatchers = new Map<string, number>();
  private anticipationCheckIntervalId: ReturnType<typeof setInterval> | null = null;
  private readonly ANTICIPATION_CHECK_INTERVAL_MS = AUTO_TRADING_TIMING.ANTICIPATION_CHECK_INTERVAL_MS;

  constructor(private deps: RotationManagerDeps) {}

  getRotationPendingWatcher(watcherId: string): RotationPendingWatcher | undefined {
    return this.rotationPendingWatchers.get(watcherId);
  }

  deleteRotationPendingWatcher(watcherId: string): void {
    this.rotationPendingWatchers.delete(watcherId);
  }

  isWatcherRecentlyRotated(watcherId: string): boolean {
    const rotatedAt = this.recentlyRotatedWatchers.get(watcherId);
    if (!rotatedAt) return false;

    const maxAge = 2 * TIME_MS.HOUR;
    if (Date.now() - rotatedAt > maxAge) {
      this.recentlyRotatedWatchers.delete(watcherId);
      return false;
    }
    return true;
  }

  startAnticipationTimer(): void {
    if (this.anticipationCheckIntervalId) return;

    this.anticipationCheckIntervalId = setInterval(() => {
      void this.checkAnticipatedRotations();
    }, this.ANTICIPATION_CHECK_INTERVAL_MS);
  }

  stopAnticipationTimer(): void {
    if (!this.anticipationCheckIntervalId) return;

    clearInterval(this.anticipationCheckIntervalId);
    this.anticipationCheckIntervalId = null;

    log('✗ [DynamicRotation] Stopped anticipation timer');
  }

  async checkAnticipatedRotations(): Promise<void> {
    if (this.rotationStates.size === 0) return;

    const nextHour = getCandleCloseTime(SHORTEST_ROTATION_INTERVAL);
    const timeUntilNextHour = nextHour - Date.now();
    if (timeUntilNextHour > getRotationAnticipationMs(SHORTEST_ROTATION_INTERVAL)) return;
    if (timeUntilNextHour < MIN_ROTATION_PREPARATION_TIME_MS) return;

    await this.rotateDueWallets(nextHour);
  }

  async checkAllRotationsOnce(): Promise<string[]> {
    if (this.rotationStates.size === 0) return [];

    return this.rotateDueWallets(getLastCloseUntil(SHORTEST_ROTATION_INTERVAL, Date.now()));
  }

  private async rotateDueWallets(hour: number): Promise<string[]> {
    const walletIds = new Set([...this.rotationStates.keys()].map(walletIdOf));
    const addedWatcherIds: string[] = [];

    for (const walletId of walletIds) {
      if (this.runningRotations.has(walletId)) continue;

      const uncheckedStates = [...this.rotationStates.entries()].filter(
        ([stateKey, state]) => stateKey.startsWith(`${walletId}:`) && state.lastCheckedHour < hour
      );
      if (uncheckedStates.length === 0) continue;

      await this.runExclusively(walletId, async () => {
        for (const [stateKey, state] of uncheckedStates) {
          addedWatcherIds.push(...await this.rotateIfDue({ walletId, stateKey, state, hour }));
        }
      });
    }

    return addedWatcherIds;
  }

  private async rotateIfDue({ walletId, stateKey, state, hour }: {
    walletId: string;
    stateKey: string;
    state: WalletRotationState;
    hour: number;
  }): Promise<string[]> {
    try {
      const { interval, marketType, limit } = state.config;
      const settings = await loadRotationSettings({
        walletId, interval, marketType, targetWatcherCount: limit, profileId: state.profileId,
      });
      state.config = buildRotationConfig(settings);
      state.rotationInterval = settings.dynamicSymbolRotationInterval;

      const rotationAt = getLastCloseUntil(state.rotationInterval, hour);
      const isAutomatic = settings.useDynamicSymbolSelection && settings.enableAutoRotation;
      const addedWatcherIds = isAutomatic && rotationAt > state.lastRotationAt
        ? await this.rotateAutomatically({ walletId, stateKey, state, hour })
        : [];

      state.lastCheckedHour = hour;
      state.lastRotationAt = Math.max(state.lastRotationAt, rotationAt);
      return addedWatcherIds;
    } catch (error) {
      log('✗ [DynamicRotation] Rotation check failed', { stateKey, error: serializeError(error) });
      return [];
    }
  }

  private async rotateAutomatically({ walletId, stateKey, state, hour }: {
    walletId: string;
    stateKey: string;
    state: WalletRotationState;
    hour: number;
  }): Promise<string[]> {
    const { interval, marketType } = state.config;
    const result = await getDynamicSymbolRotationService().executeRotation(walletId, state.userId, state.config);
    if (this.rotationStates.get(stateKey) !== state) return [];
    const isWatcherCandleClose = getLastCloseUntil(interval, hour) === hour;
    const changesTheList = result.added.length > 0 || result.removed.length > 0;
    if (changesTheList) {log('> [DynamicRotation] Applying rotation', {
      walletId,
      rotationInterval: state.rotationInterval,
      added: result.added.length,
      removed: result.removed.length,
      hour: new Date(hour).toISOString(),
    });}

    return this.applyRotationWithQueue({
      walletId,
      userId: state.userId,
      result,
      interval,
      profileId: state.profileId,
      marketType,
      targetCandleClose: isWatcherCandleClose ? hour : undefined,
    });
  }

  private async runExclusively<T>(walletId: string, rotate: () => Promise<T>): Promise<T> {
    while (this.runningRotations.has(walletId)) await this.runningRotations.get(walletId);

    const rotation = rotate();
    this.runningRotations.set(walletId, rotation.catch(() => undefined));
    try {
      return await rotation;
    } finally {
      this.runningRotations.delete(walletId);
    }
  }

  async applyRotationWithQueue({
    walletId,
    userId,
    result,
    interval,
    profileId,
    marketType = 'FUTURES',
    targetCandleClose,
  }: RotationWithQueue): Promise<string[]> {
    return applyRotationWithQueue({
      deps: this.deps,
      rotationPendingWatchers: this.rotationPendingWatchers,
      recentlyRotatedWatchers: this.recentlyRotatedWatchers,
      walletId,
      userId,
      result,
      interval,
      profileId,
      marketType,
      targetCandleClose,
    });
  }

  async startDynamicRotation(walletId: string, userId: string, settings: RotationSettings): Promise<void> {
    if (!settings.useDynamicSymbolSelection) {
      log('· Dynamic symbol selection is disabled', { walletId });
      return;
    }

    const { interval, profileId, marketType } = settings;
    const lastHour = getLastCloseUntil(SHORTEST_ROTATION_INTERVAL, Date.now());
    const stateKey = getRotationStateKey(walletId, interval);
    const state: WalletRotationState = {
      config: buildRotationConfig(settings),
      userId,
      profileId,
      rotationInterval: settings.dynamicSymbolRotationInterval,
      lastCheckedHour: lastHour,
      lastRotationAt: lastHour,
    };
    this.rotationStates.set(stateKey, state);
    this.startAnticipationTimer();

    await this.runExclusively(walletId, async () => {
      const result = await getDynamicSymbolRotationService().executeRotation(walletId, userId, state.config);
      if (this.rotationStates.get(stateKey) !== state) return;

      this.deps.addToProcessingQueue(await this.applyRotation({ walletId, userId, result, interval, profileId, marketType }));
    });
  }

  cleanupWalletMaps(walletId: string): void {
    for (const key of this.rotationPendingWatchers.keys()) {
      if (key.startsWith(`${walletId}-`)) this.rotationPendingWatchers.delete(key);
    }
    for (const key of this.recentlyRotatedWatchers.keys()) {
      if (key.startsWith(`${walletId}-`)) this.recentlyRotatedWatchers.delete(key);
    }
  }

  async stopDynamicRotation(walletId: string, stopDynamicWatchers = true): Promise<void> {
    const keysToDelete: string[] = [];
    for (const key of this.rotationStates.keys()) {
      if (key.startsWith(`${walletId}:`)) keysToDelete.push(key);
    }

    if (keysToDelete.length === 0) {
      log('· No active rotation for wallet', { walletId });
      return;
    }

    for (const key of keysToDelete) this.rotationStates.delete(key);

    if (this.rotationStates.size === 0) this.stopAnticipationTimer();

    if (stopDynamicWatchers) {
      const dynamicWatchers = await db
        .select()
        .from(activeWatchersTable)
        .where(
          and(
            eq(activeWatchersTable.walletId, walletId),
            eq(activeWatchersTable.isManual, false)
          )
        );

      for (const watcher of dynamicWatchers) {
        await this.deps.stopWatcher(watcher.walletId, watcher.symbol, watcher.interval, watcher.marketType);
      }

      log('✗ Stopped dynamic rotation and removed dynamic watchers', {
        walletId,
        watchersRemoved: dynamicWatchers.length,
      });
    } else {
      log('✗ Stopped dynamic rotation (kept existing watchers)', { walletId });
    }
  }

  async applyRotation({ walletId, userId, result, interval, profileId, marketType = 'FUTURES' }: RotationRun): Promise<string[]> {
    return applyRotation({ deps: this.deps, walletId, userId, result, interval, profileId, marketType });
  }

  async triggerManualRotation(walletId: string, userId: string, settings: SymbolSelectionSettings): Promise<RotationResult> {
    return this.runExclusively(walletId, async () => {
      const result = await getDynamicSymbolRotationService().executeRotation(walletId, userId, buildRotationConfig(settings));
      const addedWatcherIds = await this.applyRotation({
        walletId,
        userId,
        result,
        interval: settings.interval,
        profileId: settings.profileId,
        marketType: settings.marketType,
      });
      this.deps.addToProcessingQueue(addedWatcherIds);

      return result;
    });
  }

  isRotationActive(walletId: string): boolean {
    for (const key of this.rotationStates.keys()) {
      if (key.startsWith(`${walletId}:`)) return true;
    }
    return false;
  }

  getNextRotationTime(walletId: string): Date | null {
    return this.getRotationCycles(walletId)[0]?.nextRotation ?? null;
  }

  getRotationConfig(walletId: string): RotationConfig | null {
    for (const [key, state] of this.rotationStates.entries()) {
      if (key.startsWith(`${walletId}:`)) return state.config;
    }
    return null;
  }

  getRotationProfileId(walletId: string): string | undefined {
    for (const [key, state] of this.rotationStates.entries()) {
      if (key.startsWith(`${walletId}:`)) return state.profileId;
    }
    return undefined;
  }

  getRotationCycles(walletId: string): { interval: string; nextRotation: Date; config: RotationConfig }[] {
    const cycles: { interval: string; nextRotation: Date; config: RotationConfig }[] = [];

    for (const [key, state] of this.rotationStates.entries()) {
      if (!key.startsWith(`${walletId}:`)) continue;
      cycles.push({ interval: state.config.interval, nextRotation: getNextRotationOf(state), config: state.config });
    }

    return cycles.sort((a, b) => a.nextRotation.getTime() - b.nextRotation.getTime());
  }

  async restoreRotationStates(
    persistedWatchers: {
      walletId: string;
      userId: string;
      interval: string;
      marketType: string | null;
      isManual: boolean;
      profileId: string | null;
    }[],
    _getDynamicWatcherCount: (walletId: string) => number
  ): Promise<void> {
    return restoreRotationStatesImpl(
      this.startDynamicRotation.bind(this),
      persistedWatchers,
      _getDynamicWatcherCount
    );
  }
}
