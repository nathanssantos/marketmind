import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { updateStopLossOrder, updateTakeProfitOrder } from '../protection/protection-orders';
import type { ProtectionOrderResult } from '../protection/protection-orders';
import { scheduleProtectionRetry } from '../protection/protection-retry';
import { logger, serializeError } from '../../logging/logger';
import { isOrderNotFound } from '../binance/binance-errors';
import { getFuturesClient } from '../../exchange';
import type { ProtectionLeg } from '../trading/entry-protection';
import { getWebSocketService } from '../websocket';
import { buildLegNotResizedToast, buildLegResizeGivenUpToast, buildResizeNotRunToast, type LegNotResized } from './emit-position-toast';
import { placedLegOf } from './placed-protection-leg';
import { finishPendingLinkWrite, linkPlacedLegs, type PlacedLeg } from './protection-link-write';
import { type LinkedOrder, readProtectionOrdersInPlace } from './protection-orders-in-place';
import type { UserStreamContext } from './types';

export const SIZE_INCREASE_COALESCE_MS = 250;
export const RESIZE_DEBOUNCE_MS = 3000;

export interface ProtectionLegPrices {
  stopLoss?: string;
  takeProfit?: string;
  stopLossBefore?: string | null;
  takeProfitBefore?: string | null;
}

export interface ProtectionResizeOptions {
  sizeIncreased?: boolean;
  legPrices?: ProtectionLegPrices;
}

type ProtectionLegOutcome = 'PLACED' | 'REFUSED' | 'NOT_REQUESTED';

export interface ProtectionResizeOutcome {
  executionOpen: boolean;
  stopLoss: ProtectionLegOutcome;
  takeProfit: ProtectionLegOutcome;
  refusals: LegNotResized[];
  reasonNotRun?: string;
  legsMovedMeanwhile?: ProtectionLeg[];
}

export type ProtectionResizeRun = (
  executionId: string,
  walletId: string,
  symbol: string,
  legPrices: ProtectionLegPrices,
  legs: readonly ProtectionLeg[],
) => Promise<ProtectionResizeOutcome>;

const BOTH_LEGS: readonly ProtectionLeg[] = ['STOP_LOSS', 'TAKE_PROFIT'];

export interface ProtectionResizeScheduler {
  schedule: (executionId: string, walletId: string, symbol: string, options?: ProtectionResizeOptions) => void;
  cancelAll: () => void;
}

interface LegPlacement {
  result: ProtectionOrderResult | null;
  refusalReason: string | null;
}

const NOTHING_PLACED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'NOT_REQUESTED', takeProfit: 'NOT_REQUESTED', refusals: [] };
const EXECUTION_NOT_OPEN: ProtectionResizeOutcome = { ...NOTHING_PLACED, executionOpen: false };
const WALLET_NOT_READ: ProtectionResizeOutcome = { ...NOTHING_PLACED, reasonNotRun: 'The wallet could not be read' };

interface LegAttempt {
  leg: ProtectionLeg;
  reason: string | null;
  linked: LinkedOrder;
}

const readCoveredQuantity = async (wallet: Wallet, symbol: string, { algoId, orderId }: LinkedOrder): Promise<string | null> => {
  if (!algoId) return orderId ? null : '0';
  try {
    const openOrders = await getFuturesClient(wallet).getOpenAlgoOrders(symbol);
    return openOrders.find((order) => order.algoId === algoId)?.quantity ?? '0';
  } catch (error) {
    logger.warn({ symbol, algoId, error: serializeError(error) }, '[FuturesUserStream] Could not read the size a protection order still covers');
    return null;
  }
};

const refusedLegsOf = async (attempt: { wallet: Wallet; symbol: string; quantity: string; legs: LegAttempt[] }): Promise<LegNotResized[]> => {
  const { wallet, symbol, quantity, legs } = attempt;
  const refusedLegs: LegNotResized[] = [];
  for (const { leg, reason, linked } of legs) {
    if (reason === null) continue;
    refusedLegs.push({ symbol, leg, reason, quantity, covered: await readCoveredQuantity(wallet, symbol, linked) });
  }
  return refusedLegs;
};

const LEG_NOT_REQUESTED: LegPlacement = { result: null, refusalReason: null };
const LEG_LABELS: Record<ProtectionLeg, string> = { STOP_LOSS: 'SL', TAKE_PROFIT: 'TP' };

const placeLegWithRetry = async (
  leg: ProtectionLeg,
  placeFn: () => Promise<ProtectionOrderResult>,
  symbol: string,
  executionId: string,
): Promise<LegPlacement> => {
  try {
    return { result: await placeFn(), refusalReason: null };
  } catch (e: unknown) {
    if (isOrderNotFound(e)) {
      await new Promise(r => setTimeout(r, 100));
      try {
        return { result: await placeFn(), refusalReason: null };
      } catch (retryErr) {
        logger.error({ error: serializeError(retryErr), symbol, executionId }, `[FuturesUserStream] CRITICAL: Failed to place debounced ${LEG_LABELS[leg]} after retry`);
        return { result: null, refusalReason: serializeError(retryErr) };
      }
    }
    logger.error({ error: serializeError(e), symbol, executionId }, `[FuturesUserStream] CRITICAL: Failed to place debounced ${LEG_LABELS[leg]} — the order already in place, if any, was kept`);
    return { result: null, refusalReason: serializeError(e) };
  }
};

const LEG_CHANGED_MEANWHILE = 'The stop or target changed while it was being resized';

const levelUpdate = (field: ProtectionOrderField, { triggerPrice }: ProtectionOrderResult, newPrice: string | undefined): Partial<TradeExecution> =>
  newPrice === undefined ? {} : { [field]: triggerPrice ?? newPrice };

const legOutcome = (price: string | null, placement: LegPlacement): ProtectionLegOutcome => {
  if (!price) return 'NOT_REQUESTED';
  return placement.result ? 'PLACED' : 'REFUSED';
};

const priceUnlessMoved = (price: string | undefined, { before, level }: { before: string | null | undefined; level: string | null }): string | undefined =>
  before === undefined || before === level ? price : undefined;

interface ProtectionResizeRequest {
  ctx: UserStreamContext;
  executionId: string;
  walletId: string;
  symbol: string;
  legPrices?: ProtectionLegPrices;
  legs?: readonly ProtectionLeg[];
}

export const executeDebouncedSlTpUpdate = async ({ ctx, executionId, walletId, symbol, legPrices = {}, legs = BOTH_LEGS }: ProtectionResizeRequest): Promise<ProtectionResizeOutcome> => {
  try {
    await finishPendingLinkWrite(executionId);

    const [execution] = await db
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
      .limit(1);
    if (!execution) return EXECUTION_NOT_OPEN;

    const newStopLoss = priceUnlessMoved(legPrices.stopLoss, { before: legPrices.stopLossBefore, level: execution.stopLoss });
    const newTakeProfit = priceUnlessMoved(legPrices.takeProfit, { before: legPrices.takeProfitBefore, level: execution.takeProfit });
    const legsMovedMeanwhile: ProtectionLeg[] = [
      ...(newStopLoss === legPrices.stopLoss ? [] : ['STOP_LOSS' as const]),
      ...(newTakeProfit === legPrices.takeProfit ? [] : ['TAKE_PROFIT' as const]),
    ];
    const movedLegs = legsMovedMeanwhile.length > 0 ? { legsMovedMeanwhile } : {};
    const stopLossPrice = legs.includes('STOP_LOSS') ? newStopLoss ?? execution.stopLoss : null;
    const takeProfitPrice = legs.includes('TAKE_PROFIT') ? newTakeProfit ?? execution.takeProfit : null;
    if (!stopLossPrice && !takeProfitPrice) return { ...NOTHING_PLACED, ...movedLegs };

    const walletRow = await ctx.getCachedWallet(walletId);
    if (!walletRow) return WALLET_NOT_READ;

    const qty = parseFloat(execution.quantity);
    const linkedStopLoss: LinkedOrder = { algoId: execution.stopLossAlgoId, orderId: execution.stopLossOrderId };
    const linkedTakeProfit: LinkedOrder = { algoId: execution.takeProfitAlgoId, orderId: execution.takeProfitOrderId };
    const findOrderInPlace = await readProtectionOrdersInPlace({ wallet: walletRow, symbol, quantity: qty, linkedOrders: [linkedStopLoss, linkedTakeProfit] });

    const stopLoss = stopLossPrice
      ? await placeLegWithRetry(
          'STOP_LOSS',
          async () => findOrderInPlace(linkedStopLoss, stopLossPrice) ?? updateStopLossOrder({ wallet: walletRow, symbol, side: execution.side, quantity: qty, triggerPrice: parseFloat(stopLossPrice), marketType: 'FUTURES', currentAlgoId: execution.stopLossAlgoId, currentOrderId: execution.stopLossOrderId, currentTriggerPrice: execution.stopLoss, executionId }),
          symbol, executionId,
        )
      : LEG_NOT_REQUESTED;

    const takeProfit = takeProfitPrice
      ? await placeLegWithRetry(
          'TAKE_PROFIT',
          async () => findOrderInPlace(linkedTakeProfit, takeProfitPrice) ?? updateTakeProfitOrder({ wallet: walletRow, symbol, side: execution.side, quantity: qty, triggerPrice: parseFloat(takeProfitPrice), marketType: 'FUTURES', currentAlgoId: execution.takeProfitAlgoId, currentOrderId: execution.takeProfitOrderId, currentTriggerPrice: execution.takeProfit, executionId }),
          symbol, executionId,
        )
      : LEG_NOT_REQUESTED;

    const legsPlaced: PlacedLeg[] = [
      ...(stopLoss.result ? [placedLegOf({ wallet: walletRow, execution, field: 'stopLoss', result: stopLoss.result, update: levelUpdate('stopLoss', stopLoss.result, newStopLoss) })] : []),
      ...(takeProfit.result ? [placedLegOf({ wallet: walletRow, execution, field: 'takeProfit', result: takeProfit.result, update: levelUpdate('takeProfit', takeProfit.result, newTakeProfit) })] : []),
    ];
    const { missed } = await linkPlacedLegs({ executionId, symbol, legs: legsPlaced });
    if (missed.length > 0) {
      logger.warn({ executionId, symbol, missed }, '[FuturesUserStream] Trade closed or changed during the resize, its new orders were cancelled');
      return { ...NOTHING_PLACED, ...movedLegs, reasonNotRun: LEG_CHANGED_MEANWHILE };
    }
    logger.info({ executionId, symbol, qty }, '[FuturesUserStream] Debounced SL/TP update after pyramid');

    return {
      executionOpen: true,
      ...movedLegs,
      stopLoss: legOutcome(stopLossPrice, stopLoss),
      takeProfit: legOutcome(takeProfitPrice, takeProfit),
      refusals: await refusedLegsOf({
        wallet: walletRow,
        symbol,
        quantity: execution.quantity,
        legs: [
          { leg: 'STOP_LOSS', reason: stopLoss.refusalReason, linked: linkedStopLoss },
          { leg: 'TAKE_PROFIT', reason: takeProfit.refusalReason, linked: linkedTakeProfit },
        ],
      }),
    };
  } catch (e) {
    logger.error({ error: serializeError(e), executionId, symbol }, '[FuturesUserStream] Debounced SL/TP update failed');
    return { ...NOTHING_PLACED, reasonNotRun: serializeError(e) };
  }
};

interface ScheduledResize {
  executionId: string;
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

export const createProtectionResizeScheduler = (
  run: ProtectionResizeRun,
  waitBeforeTheSeries: (executionId: string) => Promise<void> | null = () => null,
): ProtectionResizeScheduler => {
  const resizes = new Map<string, ScheduledResize>();
  const lastRunOfSymbol = new Map<string, Promise<void>>();

  const announceGivenUp = ({ lastRefusals }: ScheduledResize, walletId: string, symbol: string): void => {
    const notices = lastRefusals.length > 0 ? lastRefusals.map(buildLegResizeGivenUpToast) : [buildResizeNotRunToast(symbol)];
    for (const notice of notices) getWebSocketService()?.emitNotification(walletId, notice);
  };

  const followUpFailedTry = (resize: ScheduledResize, key: string, walletId: string, symbol: string, { refusals, reasonNotRun }: ProtectionResizeOutcome): void => {
    const { executionId, retries } = resize;
    for (const refusal of refusals) {
      if (resize.announcedLegs.has(refusal.leg)) continue;
      resize.announcedLegs.add(refusal.leg);
      getWebSocketService()?.emitNotification(walletId, buildLegNotResizedToast(refusal));
    }
    if (resize.cancelWait) return;
    if (reasonNotRun === undefined) {
      resize.lastRefusals = refusals;
      resize.legs = refusals.map(({ leg }) => leg);
    }

    const pendingRetry = scheduleProtectionRetry(retries, () => fire(key, walletId, symbol));
    if (!pendingRetry) {
      logger.error({ executionId, symbol, refusals: resize.lastRefusals, reasonNotRun, retries }, '[FuturesUserStream] CRITICAL: Protection resize still not done after the last retry');
      announceGivenUp(resize, walletId, symbol);
      return;
    }
    resize.retries += 1;
    resize.cancelWait = pendingRetry.cancel;
  };

  const runInSeries = ({ resize, key, walletId, symbol }: { resize: ScheduledResize; key: string; walletId: string; symbol: string }): void => {
    const symbolKey = `${walletId}:${symbol}`;
    const previousRun = lastRunOfSymbol.get(symbolKey) ?? Promise.resolve();
    const thisRun = previousRun.then(async () => {
      const { executionId, legs } = resize;
      const applied = { ...resize.legPrices };
      try {
        const outcome = await run(executionId, walletId, symbol, applied, legs).catch((error: unknown) => ({ ...NOTHING_PLACED, reasonNotRun: serializeError(error) }));
        const cancelled = resizes.get(key) !== resize;
        if (cancelled) return;
        resize.legPrices = withoutAppliedLegPrices(resize.legPrices, applied, outcome);
        if (outcome.refusals.length > 0 || outcome.reasonNotRun !== undefined) followUpFailedTry(resize, key, walletId, symbol, outcome);
      } catch (error) {
        logger.error({ error: serializeError(error), executionId, symbol }, '[FuturesUserStream] Protection resize run failed');
      }
    });
    lastRunOfSymbol.set(symbolKey, thisRun);
  };

  const fire = (key: string, walletId: string, symbol: string): void => {
    const resize = resizes.get(key);
    if (!resize) return;

    resize.cancelWait = null;
    resize.joinsSizeIncrease = false;
    resize.lastRunAt = Date.now();
    const placement = waitBeforeTheSeries(resize.executionId);
    if (!placement) {
      runInSeries({ resize, key, walletId, symbol });
      return;
    }
    void placement.then(() => {
      if (resizes.get(key) === resize) runInSeries({ resize, key, walletId, symbol });
    });
  };

  return {
    schedule: (executionId, walletId, symbol, options = {}) => {
      const key = `${walletId}:${symbol}:${executionId}`;
      const resize: ScheduledResize = resizes.get(key) ?? {
        executionId,
        cancelWait: null,
        joinsSizeIncrease: false,
        legPrices: {},
        lastRunAt: null,
        retries: 0,
        legs: BOTH_LEGS,
        announcedLegs: new Set(),
        lastRefusals: [],
      };
      resizes.set(key, resize);

      resize.retries = 0;
      resize.legs = BOTH_LEGS;
      resize.announcedLegs = new Set();
      resize.lastRefusals = [];
      resize.legPrices = {
        ...resize.legPrices,
        ...stopLossPriceOf(options.legPrices ?? {}),
        ...takeProfitPriceOf(options.legPrices ?? {}),
      };

      if (resize.cancelWait && resize.joinsSizeIncrease) return;
      resize.cancelWait?.();

      const repeatsRecentRun = resize.lastRunAt !== null && Date.now() - resize.lastRunAt < RESIZE_DEBOUNCE_MS;
      const runsSoon = options.sizeIncreased === true && !repeatsRecentRun;
      resize.joinsSizeIncrease = runsSoon;
      const timer = setTimeout(() => fire(key, walletId, symbol), runsSoon ? SIZE_INCREASE_COALESCE_MS : RESIZE_DEBOUNCE_MS);
      resize.cancelWait = () => clearTimeout(timer);
    },
    cancelAll: () => {
      for (const resize of resizes.values()) resize.cancelWait?.();
      resizes.clear();
    },
  };
};
