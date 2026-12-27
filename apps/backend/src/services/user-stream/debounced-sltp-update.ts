import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { updateStopLossOrder, updateTakeProfitOrder } from '../protection-orders';
import type { ProtectionOrderResult } from '../protection-orders';
import { logger, serializeError } from '../logger';
import { isOrderNotFound } from '../binance-errors';
import type { UserStreamContext } from './types';

export const SIZE_INCREASE_COALESCE_MS = 250;
export const RESIZE_DEBOUNCE_MS = 3000;

export interface ProtectionLegPrices {
  stopLoss?: string;
  takeProfit?: string;
}

export interface ProtectionResizeOptions {
  sizeIncreased?: boolean;
  legPrices?: ProtectionLegPrices;
}

export type ProtectionLegOutcome = 'PLACED' | 'REFUSED' | 'NOT_REQUESTED';

export interface ProtectionResizeOutcome {
  executionOpen: boolean;
  stopLoss: ProtectionLegOutcome;
  takeProfit: ProtectionLegOutcome;
}

export type ProtectionResizeRun = (
  executionId: string,
  walletId: string,
  symbol: string,
  legPrices: ProtectionLegPrices,
) => Promise<ProtectionResizeOutcome>;

export interface ProtectionResizeScheduler {
  schedule: (executionId: string, walletId: string, symbol: string, options?: ProtectionResizeOptions) => void;
  cancelAll: () => void;
}

const NOTHING_PLACED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'NOT_REQUESTED', takeProfit: 'NOT_REQUESTED' };
const EXECUTION_NOT_OPEN: ProtectionResizeOutcome = { ...NOTHING_PLACED, executionOpen: false };

const placeOrderWithRetry = async (
  placeFn: () => Promise<ProtectionOrderResult>,
  label: string,
  symbol: string,
  executionId: string,
): Promise<ProtectionOrderResult | null> => {
  try {
    return await placeFn();
  } catch (e: unknown) {
    if (isOrderNotFound(e)) {
      await new Promise(r => setTimeout(r, 100));
      try {
        return await placeFn();
      } catch (retryErr) {
        logger.error({ error: serializeError(retryErr), symbol, executionId }, `[FuturesUserStream] CRITICAL: Failed to place debounced ${label} after retry`);
      }
    } else {
      logger.error({ error: serializeError(e), symbol, executionId }, `[FuturesUserStream] CRITICAL: Failed to place debounced ${label} — position may be unprotected`);
    }
    return null;
  }
};

const buildProtectionUpdate = (
  result: ProtectionOrderResult | null,
  prefix: 'stopLoss' | 'takeProfit',
  pendingPrice: string | undefined,
): Record<string, unknown> => {
  if (!result) return {};
  return {
    [`${prefix}AlgoId`]: result.isAlgoOrder ? (result.algoId ?? null) : null,
    [`${prefix}OrderId`]: result.isAlgoOrder ? null : (result.orderId ?? null),
    [`${prefix}IsAlgo`]: result.isAlgoOrder,
    ...(pendingPrice === undefined ? {} : { [prefix]: result.triggerPrice ?? pendingPrice }),
  };
};

const legOutcome = (price: string | null, result: ProtectionOrderResult | null): ProtectionLegOutcome => {
  if (!price) return 'NOT_REQUESTED';
  return result ? 'PLACED' : 'REFUSED';
};

export const executeDebouncedSlTpUpdate = async (
  ctx: UserStreamContext,
  executionId: string,
  walletId: string,
  symbol: string,
  legPrices: ProtectionLegPrices = {},
): Promise<ProtectionResizeOutcome> => {
  try {
    const [execution] = await db
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
      .limit(1);
    if (!execution) return EXECUTION_NOT_OPEN;

    const walletRow = await ctx.getCachedWallet(walletId);
    if (!walletRow) return NOTHING_PLACED;

    const stopLossPrice = legPrices.stopLoss ?? execution.stopLoss;
    const takeProfitPrice = legPrices.takeProfit ?? execution.takeProfit;
    if (!stopLossPrice && !takeProfitPrice) return NOTHING_PLACED;

    const qty = parseFloat(execution.quantity);

    const newSlResult = stopLossPrice
      ? await placeOrderWithRetry(
          () => updateStopLossOrder({ wallet: walletRow, symbol, side: execution.side, quantity: qty, triggerPrice: parseFloat(stopLossPrice), marketType: 'FUTURES', currentAlgoId: execution.stopLossAlgoId, currentOrderId: execution.stopLossOrderId }),
          'SL', symbol, executionId,
        )
      : null;

    const newTpResult = takeProfitPrice
      ? await placeOrderWithRetry(
          () => updateTakeProfitOrder({ wallet: walletRow, symbol, side: execution.side, quantity: qty, triggerPrice: parseFloat(takeProfitPrice), marketType: 'FUTURES', currentAlgoId: execution.takeProfitAlgoId, currentOrderId: execution.takeProfitOrderId }),
          'TP', symbol, executionId,
        )
      : null;

    const slUpdate = buildProtectionUpdate(newSlResult, 'stopLoss', legPrices.stopLoss);
    const tpUpdate = buildProtectionUpdate(newTpResult, 'takeProfit', legPrices.takeProfit);

    await db.update(tradeExecutions).set({
      ...slUpdate,
      ...tpUpdate,
      updatedAt: new Date(),
    }).where(eq(tradeExecutions.id, executionId));

    logger.info({ executionId, symbol, qty }, '[FuturesUserStream] Debounced SL/TP update after pyramid');

    return {
      executionOpen: true,
      stopLoss: legOutcome(stopLossPrice, newSlResult),
      takeProfit: legOutcome(takeProfitPrice, newTpResult),
    };
  } catch (e) {
    logger.error({ error: serializeError(e), executionId, symbol }, '[FuturesUserStream] Debounced SL/TP update failed');
    return NOTHING_PLACED;
  }
};

interface ScheduledResize {
  executionId: string;
  timer: ReturnType<typeof setTimeout> | null;
  joinsSizeIncrease: boolean;
  legPrices: ProtectionLegPrices;
  lastRunAt: number | null;
  inFlight: Promise<void>;
}

const withoutAppliedLegPrices = (
  pending: ProtectionLegPrices,
  applied: ProtectionLegPrices,
  outcome: ProtectionResizeOutcome,
): ProtectionLegPrices => {
  if (!outcome.executionOpen) return {};
  const stopLossPlaced = outcome.stopLoss === 'PLACED' && pending.stopLoss === applied.stopLoss;
  const takeProfitPlaced = outcome.takeProfit === 'PLACED' && pending.takeProfit === applied.takeProfit;
  return {
    ...(stopLossPlaced || pending.stopLoss === undefined ? {} : { stopLoss: pending.stopLoss }),
    ...(takeProfitPlaced || pending.takeProfit === undefined ? {} : { takeProfit: pending.takeProfit }),
  };
};

export const createProtectionResizeScheduler = (run: ProtectionResizeRun): ProtectionResizeScheduler => {
  const resizes = new Map<string, ScheduledResize>();

  const fire = (key: string, walletId: string, symbol: string): void => {
    const resize = resizes.get(key);
    if (!resize) return;

    resize.timer = null;
    resize.joinsSizeIncrease = false;
    resize.lastRunAt = Date.now();
    resize.inFlight = resize.inFlight.then(async () => {
      const { executionId } = resize;
      const applied = { ...resize.legPrices };
      try {
        const outcome = await run(executionId, walletId, symbol, applied);
        if (resize.executionId !== executionId) return;
        resize.legPrices = withoutAppliedLegPrices(resize.legPrices, applied, outcome);
      } catch (error) {
        logger.error({ error: serializeError(error), executionId, symbol }, '[FuturesUserStream] Protection resize run failed');
      }
    });
  };

  return {
    schedule: (executionId, walletId, symbol, options = {}) => {
      const key = `${walletId}:${symbol}`;
      const resize: ScheduledResize = resizes.get(key) ?? {
        executionId,
        timer: null,
        joinsSizeIncrease: false,
        legPrices: {},
        lastRunAt: null,
        inFlight: Promise.resolve(),
      };
      resizes.set(key, resize);

      const pendingLegPrices = resize.executionId === executionId ? resize.legPrices : {};
      resize.executionId = executionId;
      resize.legPrices = {
        ...pendingLegPrices,
        ...(options.legPrices?.stopLoss === undefined ? {} : { stopLoss: options.legPrices.stopLoss }),
        ...(options.legPrices?.takeProfit === undefined ? {} : { takeProfit: options.legPrices.takeProfit }),
      };

      if (resize.timer && resize.joinsSizeIncrease) return;
      if (resize.timer) clearTimeout(resize.timer);

      const repeatsRecentRun = resize.lastRunAt !== null && Date.now() - resize.lastRunAt < RESIZE_DEBOUNCE_MS;
      const runsSoon = options.sizeIncreased === true && !repeatsRecentRun;
      resize.joinsSizeIncrease = runsSoon;
      resize.timer = setTimeout(() => fire(key, walletId, symbol), runsSoon ? SIZE_INCREASE_COALESCE_MS : RESIZE_DEBOUNCE_MS);
    },
    cancelAll: () => {
      for (const resize of resizes.values()) {
        if (resize.timer) clearTimeout(resize.timer);
      }
      resizes.clear();
    },
  };
};
