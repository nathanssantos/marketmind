import type { TimeInterval, MarketType } from '@marketmind/types';
import { COOLDOWN_CORRUPTION_CHECK, COOLDOWN_GAP_CHECK, TIME_MS } from '../../constants';
import { logger, serializeError } from '../../logging/logger';
import { MaintenanceLogBuffer, outputMaintenanceResults } from '../auto-trading/watcher-batch-logger';
import { isCustomSymbol } from '../custom-symbols/custom-symbol-registry';
import { getActivePairsWithSubscriptions } from './active-pairs';
import { detectAndFixCorruptedKlines, detectAndFixMisalignedKlines } from './corruption-detection';
import { detectGaps, fillGaps } from './gap-detection';
import { findMaintenanceLog, recordCorruptionCheck, recordGapCheck, shouldCheckCorruption, shouldCheckGaps } from './maintenance-log';
import { checkAfterReconnection } from './reconnection-validator';
import type { ActivePair, KlineMaintenanceStartOptions } from './types';

const GAP_CHECK_INTERVAL = 2 * TIME_MS.HOUR;

interface MaintenanceStatusEntry {
  symbol: string;
  interval: string;
  marketType: string;
  lastGapCheck: Date | null;
  lastCorruptionCheck: Date | null;
  gapsFound: number;
  corruptedFixed: number;
  updatedAt: Date;
}

const checkGaps = async (pair: ActivePair, logBuffer: MaintenanceLogBuffer): Promise<void> => {
  const gaps = await detectGaps(pair);
  const candlesFilled = await fillGaps(gaps, true);
  await recordGapCheck(pair, gaps.length);
  if (gaps.length === 0) return;
  logBuffer.addGapFill({ ...pair, gapsFound: gaps.length, candlesFilled, status: candlesFilled > 0 ? 'success' : 'partial' });
};

const checkCorruption = async (pair: ActivePair, logBuffer: MaintenanceLogBuffer): Promise<void> => {
  const { corruptedFound, fixed } = await detectAndFixCorruptedKlines(pair, true);
  await recordCorruptionCheck(pair, fixed);
  if (corruptedFound === 0) return;
  const statusWhenIncomplete = fixed > 0 ? 'partial' : 'error';
  logBuffer.addCorruptionFix({ ...pair, corruptedFound, fixed, status: fixed === corruptedFound ? 'success' : statusWhenIncomplete });
};

export class KlineMaintenance {
  private checkInterval: NodeJS.Timeout | null = null;
  private isRunning = false;
  private gapCheckCooldownMs = COOLDOWN_GAP_CHECK;
  private corruptionCheckCooldownMs = COOLDOWN_CORRUPTION_CHECK;
  private gapsOnly = false;

  async start({ gapsOnly = false, skipStartupSync, delayMs }: KlineMaintenanceStartOptions = {}): Promise<void> {
    if (this.checkInterval) return;
    this.gapsOnly = gapsOnly;
    this.checkInterval = setInterval(() => void this.checkAndFillGaps(), GAP_CHECK_INTERVAL);

    if (!skipStartupSync) await this.runStartupSync();
    else if (delayMs) setTimeout(() => void this.runStartupSync(), delayMs);
  }

  stop(): void {
    if (!this.checkInterval) return;
    clearInterval(this.checkInterval);
    this.checkInterval = null;
  }

  isPeriodicScheduled(): boolean {
    return this.checkInterval !== null;
  }

  async checkAndFillGaps(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    try {
      const activePairs = await getActivePairsWithSubscriptions();
      if (activePairs.length === 0) return;

      const logBuffer = new MaintenanceLogBuffer('periodic');
      logBuffer.setPairsChecked(activePairs.length);
      for (const pair of activePairs) await this.checkPairIfDue(pair, logBuffer);
      outputMaintenanceResults(logBuffer.toResult());
    } catch (error) {
      logger.error({ error: serializeError(error) }, 'Error in gap check cycle');
    } finally {
      this.isRunning = false;
    }
  }

  async forceCheckSymbol(symbol: string, interval: TimeInterval, marketType: MarketType = 'FUTURES'): Promise<{ gapsFilled: number; corruptedFixed: number }> {
    const pair: ActivePair = { symbol, interval, marketType };

    if (isCustomSymbol(symbol)) {
      logger.debug(pair, '[KlineMaintenance] forceCheckSymbol skipped — custom symbol uses CustomSymbolService backfill');
      return { gapsFilled: 0, corruptedFixed: 0 };
    }

    const misalignedDeleted = await detectAndFixMisalignedKlines(pair);
    const gaps = await detectGaps(pair);
    const candlesFilled = await fillGaps(gaps);
    const { fixed: corruptedFixed } = await detectAndFixCorruptedKlines(pair, true);

    await recordGapCheck(pair, gaps.length + misalignedDeleted);
    await recordCorruptionCheck(pair, corruptedFixed);

    return { gapsFilled: misalignedDeleted + candlesFilled, corruptedFixed };
  }

  async checkAfterReconnection(): Promise<{ checked: number; fixed: number }> {
    return checkAfterReconnection(await getActivePairsWithSubscriptions());
  }

  getCooldowns(): { gapCheckMs: number; corruptionCheckMs: number } {
    return { gapCheckMs: this.gapCheckCooldownMs, corruptionCheckMs: this.corruptionCheckCooldownMs };
  }

  setCooldowns(gapCheckMs: number, corruptionCheckMs: number): void {
    this.gapCheckCooldownMs = gapCheckMs;
    this.corruptionCheckCooldownMs = corruptionCheckMs;
    logger.info({ gapCheckMs, corruptionCheckMs }, '[KlineMaintenance] Cooldowns updated');
  }

  async repairAll(): Promise<{ pairsChecked: number; gapsFilled: number; corruptedFixed: number }> {
    const activePairs = await getActivePairsWithSubscriptions();
    const totals = { pairsChecked: activePairs.length, gapsFilled: 0, corruptedFixed: 0 };

    for (const pair of activePairs) {
      try {
        const { gapsFilled, corruptedFixed } = await this.forceCheckSymbol(pair.symbol, pair.interval, pair.marketType);
        totals.gapsFilled += gapsFilled;
        totals.corruptedFixed += corruptedFixed;
      } catch (error) {
        logger.error({ pair, error }, '[repairAll] Error repairing pair');
      }
    }

    return totals;
  }

  async getStatusEntries(): Promise<MaintenanceStatusEntry[]> {
    const activePairs = await getActivePairsWithSubscriptions();
    const entries = await Promise.all(activePairs.map(async (pair): Promise<MaintenanceStatusEntry> => {
      const log = await findMaintenanceLog(pair);
      return {
        ...pair,
        lastGapCheck: log?.lastGapCheck ?? null,
        lastCorruptionCheck: log?.lastCorruptionCheck ?? null,
        gapsFound: log?.gapsFound ?? 0,
        corruptedFixed: log?.corruptedFixed ?? 0,
        updatedAt: log?.updatedAt ?? new Date(0),
      };
    }));
    return entries.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  private async runStartupSync(): Promise<void> {
    const logBuffer = new MaintenanceLogBuffer('startup');

    const [pairsChecked] = await Promise.all([
      this.checkGapsOnStartup(logBuffer),
      this.gapsOnly ? Promise.resolve() : this.checkCorruptionOnStartup(logBuffer),
    ]);

    logBuffer.setPairsChecked(pairsChecked);
    outputMaintenanceResults(logBuffer.toResult());

    await this.checkAndFillGaps();
  }

  private async checkCorruptionOnStartup(logBuffer: MaintenanceLogBuffer): Promise<void> {
    try {
      for (const pair of await getActivePairsWithSubscriptions()) {
        try {
          await checkCorruption(pair, logBuffer);
        } catch (error) {
          logger.error({ pair, error }, 'Error checking corruption for pair on startup');
        }
      }
    } catch (error) {
      logger.error({ error: serializeError(error) }, 'Error in startup corruption check');
    }
  }

  private async checkGapsOnStartup(logBuffer: MaintenanceLogBuffer): Promise<number> {
    try {
      const activePairs = await getActivePairsWithSubscriptions();
      for (const activePair of activePairs) {
        try {
          if (await shouldCheckGaps(activePair, this.gapCheckCooldownMs)) await checkGaps(activePair, logBuffer);
          else logBuffer.addGapFill({ ...activePair, gapsFound: 0, candlesFilled: 0, status: 'skipped', reason: 'Cooldown active' });
        } catch (error) {
          logger.error({ activePair, error }, 'Error checking gaps for active pair');
          const reason = error instanceof Error ? error.message : 'Unknown error';
          logBuffer.addGapFill({ ...activePair, gapsFound: 0, candlesFilled: 0, status: 'error', reason });
        }
      }
      return activePairs.length;
    } catch (error) {
      logger.error({ error: serializeError(error) }, 'Error in initial gap check');
      return 0;
    }
  }

  private async checkPairIfDue(pair: ActivePair, logBuffer: MaintenanceLogBuffer): Promise<void> {
    try {
      if (await shouldCheckGaps(pair, this.gapCheckCooldownMs)) await checkGaps(pair, logBuffer);
      if (!this.gapsOnly && await shouldCheckCorruption(pair, this.corruptionCheckCooldownMs)) await checkCorruption(pair, logBuffer);
    } catch (error) {
      logger.error({ pair, error }, 'Error checking gaps for pair');
    }
  }
}

let klineMaintenanceInstance: KlineMaintenance | null = null;

export const getKlineMaintenance = (): KlineMaintenance => {
  klineMaintenanceInstance ??= new KlineMaintenance();
  return klineMaintenanceInstance;
};
