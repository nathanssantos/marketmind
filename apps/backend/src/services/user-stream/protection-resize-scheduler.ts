import { logger, serializeError } from '../../logging/logger';
import { scheduleProtectionRetry } from '../protection/protection-retry';
import type { ProtectionLeg } from '../trading/entry-protection';
import { getWebSocketService } from '../websocket';
import { buildLegNotResizedToast, buildLegResizeGivenUpToast, buildResizeNotRunToast, type LegNotResized } from './emit-position-toast';
import { BOTH_LEGS, NOTHING_PLACED, type ProtectionLegPrices, type ProtectionResizeOutcome, type ProtectionResizeRequest } from './resize-protection';

export const SIZE_INCREASE_COALESCE_MS = 250;
export const RESIZE_DEBOUNCE_MS = 3000;

export interface ProtectionResizeOptions {
  sizeIncreased?: boolean;
  legPrices?: ProtectionLegPrices;
}

type ProtectionResizeRun = (request: Required<ProtectionResizeRequest>) => Promise<ProtectionResizeOutcome>;

interface ProtectionResizeScheduler {
  schedule: (executionId: string, walletId: string, symbol: string, options?: ProtectionResizeOptions) => void;
  cancelAll: () => void;
}

interface ScheduledResize {
  key: string;
  executionId: string;
  walletId: string;
  symbol: string;
  cancelWait: (() => void) | null;
  joinsSizeIncrease: boolean;
  legPrices: ProtectionLegPrices;
  lastRunAt: number | null;
  retries: number;
  legs: readonly ProtectionLeg[];
  announcedLegs: Set<ProtectionLeg>;
  lastRefusals: LegNotResized[];
}

const stopLossPriceOf = ({ stopLoss, stopLossBefore }: ProtectionLegPrices): ProtectionLegPrices =>
  stopLoss === undefined ? {} : { stopLoss, stopLossBefore };

const takeProfitPriceOf = ({ takeProfit, takeProfitBefore }: ProtectionLegPrices): ProtectionLegPrices =>
  takeProfit === undefined ? {} : { takeProfit, takeProfitBefore };

const withoutAppliedLegPrices = (
  pending: ProtectionLegPrices,
  applied: ProtectionLegPrices,
  outcome: ProtectionResizeOutcome,
): ProtectionLegPrices => {
  if (!outcome.executionOpen) return {};
  const wasMoved = (leg: ProtectionLeg): boolean => outcome.legsMovedMeanwhile?.includes(leg) ?? false;
  const stopLossSettled = (outcome.stopLoss === 'PLACED' || wasMoved('STOP_LOSS')) && pending.stopLoss === applied.stopLoss;
  const takeProfitSettled = (outcome.takeProfit === 'PLACED' || wasMoved('TAKE_PROFIT')) && pending.takeProfit === applied.takeProfit;
  return {
    ...(stopLossSettled ? {} : stopLossPriceOf(pending)),
    ...(takeProfitSettled ? {} : takeProfitPriceOf(pending)),
  };
};

const announceRefusals = ({ walletId, announcedLegs }: ScheduledResize, refusals: LegNotResized[]): void => {
  for (const refusal of refusals) {
    if (announcedLegs.has(refusal.leg)) continue;
    announcedLegs.add(refusal.leg);
    getWebSocketService()?.emitNotification(walletId, buildLegNotResizedToast(refusal));
  }
};

const announceGivenUp = ({ walletId, symbol, lastRefusals }: ScheduledResize): void => {
  const notices = lastRefusals.length > 0 ? lastRefusals.map(buildLegResizeGivenUpToast) : [buildResizeNotRunToast(symbol)];
  for (const notice of notices) getWebSocketService()?.emitNotification(walletId, notice);
};

export const createProtectionResizeScheduler = (
  run: ProtectionResizeRun,
  waitBeforeTheSeries: (executionId: string) => Promise<void> | null = () => null,
): ProtectionResizeScheduler => {
  const resizes = new Map<string, ScheduledResize>();
  const lastRunOfSymbol = new Map<string, Promise<void>>();
  const isCancelled = (resize: ScheduledResize): boolean => resizes.get(resize.key) !== resize;

  const followUpFailedTry = (resize: ScheduledResize, { refusals, reasonNotRun }: ProtectionResizeOutcome): void => {
    announceRefusals(resize, refusals);
    if (resize.cancelWait) return;
    if (reasonNotRun === undefined) {
      resize.lastRefusals = refusals;
      resize.legs = refusals.map(({ leg }) => leg);
    }

    const { executionId, symbol, retries } = resize;
    const pendingRetry = scheduleProtectionRetry(retries, () => fire(resize));
    if (!pendingRetry) {
      logger.error({ executionId, symbol, refusals: resize.lastRefusals, reasonNotRun, retries }, '[FuturesUserStream] CRITICAL: Protection resize still not done after the last retry');
      announceGivenUp(resize);
      return;
    }
    resize.retries += 1;
    resize.cancelWait = pendingRetry.cancel;
  };

  const runNow = async (resize: ScheduledResize): Promise<void> => {
    const { executionId, walletId, symbol, legs } = resize;
    const applied = { ...resize.legPrices };
    try {
      const outcome = await run({ executionId, walletId, symbol, legPrices: applied, legs })
        .catch((error: unknown) => ({ ...NOTHING_PLACED, reasonNotRun: serializeError(error) }));
      if (isCancelled(resize)) return;
      resize.legPrices = withoutAppliedLegPrices(resize.legPrices, applied, outcome);
      if (outcome.refusals.length > 0 || outcome.reasonNotRun !== undefined) followUpFailedTry(resize, outcome);
    } catch (error) {
      logger.error({ error: serializeError(error), executionId, symbol }, '[FuturesUserStream] Protection resize run failed');
    }
  };

  const runInSeries = (resize: ScheduledResize): void => {
    const symbolKey = `${resize.walletId}:${resize.symbol}`;
    const previousRun = lastRunOfSymbol.get(symbolKey) ?? Promise.resolve();
    lastRunOfSymbol.set(symbolKey, previousRun.then(() => runNow(resize)));
  };

  const fire = (resize: ScheduledResize): void => {
    if (isCancelled(resize)) return;
    resize.cancelWait = null;
    resize.joinsSizeIncrease = false;
    resize.lastRunAt = Date.now();

    const placement = waitBeforeTheSeries(resize.executionId);
    if (!placement) {
      runInSeries(resize);
      return;
    }
    void placement.then(() => {
      if (!isCancelled(resize)) runInSeries(resize);
    });
  };

  const waitToFire = (resize: ScheduledResize, sizeIncreased: boolean): void => {
    const repeatsRecentRun = resize.lastRunAt !== null && Date.now() - resize.lastRunAt < RESIZE_DEBOUNCE_MS;
    const runsSoon = sizeIncreased && !repeatsRecentRun;
    resize.joinsSizeIncrease = runsSoon;
    const timer = setTimeout(() => fire(resize), runsSoon ? SIZE_INCREASE_COALESCE_MS : RESIZE_DEBOUNCE_MS);
    resize.cancelWait = () => clearTimeout(timer);
  };

  const isWaitingWithASizeIncrease = ({ cancelWait, joinsSizeIncrease }: ScheduledResize): boolean => cancelWait !== null && joinsSizeIncrease;

  return {
    schedule: (executionId, walletId, symbol, { legPrices = {}, sizeIncreased = false } = {}) => {
      const key = `${walletId}:${symbol}:${executionId}`;
      const current = resizes.get(key);
      const resize: ScheduledResize = Object.assign(current ?? { cancelWait: null, joinsSizeIncrease: false, lastRunAt: null }, {
        key,
        executionId,
        walletId,
        symbol,
        legPrices: { ...current?.legPrices, ...stopLossPriceOf(legPrices), ...takeProfitPriceOf(legPrices) },
        retries: 0,
        legs: BOTH_LEGS,
        announcedLegs: new Set<ProtectionLeg>(),
        lastRefusals: [],
      });
      resizes.set(key, resize);

      if (isWaitingWithASizeIncrease(resize)) return;
      resize.cancelWait?.();
      waitToFire(resize, sizeIncreased);
    },
    cancelAll: () => {
      for (const { cancelWait } of resizes.values()) cancelWait?.();
      resizes.clear();
    },
  };
};
