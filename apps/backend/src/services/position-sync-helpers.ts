import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { OrphanedPositionEntry, UnknownPositionEntry, UpdatedPositionEntry } from '@marketmind/logger';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { orders, tradeExecutions } from '../db/schema';
import type { Wallet } from '../db/schema';
import { autoTradingService } from './auto-trading';
import { getPositions } from './binance-futures-client';
import { logger, serializeError } from './logger';
import { findAppOrderThatOpened, type AdoptedPosition } from './position-opening-order';
import { legFailure } from './trading/entry-protection';
import { broadcastStoredExecution } from './stored-execution-broadcast';
import { emitEntryProtectionFailures } from './user-stream/entry-protection-alert';

export interface SyncResult {
  walletId: string;
  synced: boolean;
  changes: {
    orphanedPositions: string[];
    unknownPositions: string[];
    updatedPositions: string[];
    balanceUpdated: boolean;
  };
  errors: string[];
  detailedOrphaned?: OrphanedPositionEntry[];
  detailedUnknown?: UnknownPositionEntry[];
  detailedUpdated?: UpdatedPositionEntry[];
}

export const createEmptySyncResult = (walletId: string): SyncResult => ({
  walletId,
  synced: true,
  changes: {
    orphanedPositions: [],
    unknownPositions: [],
    updatedPositions: [],
    balanceUpdated: false,
  },
  errors: [],
  detailedOrphaned: [],
  detailedUnknown: [],
  detailedUpdated: [],
});

export const createFailedSyncResult = (walletId: string, errorMsg: string): SyncResult => ({
  walletId,
  synced: false,
  changes: {
    orphanedPositions: [],
    unknownPositions: [],
    updatedPositions: [],
    balanceUpdated: false,
  },
  errors: [errorMsg],
});

export interface PositionToProtect extends AdoptedPosition {
  wallet: Wallet;
  executionId: string;
}

type ProtectionLeg = Parameters<typeof legFailure>[0];

interface PlacedLeg {
  algoId: string | null;
  orderId: string | null;
  isAlgo: boolean;
}

interface LegOutcome {
  placed: PlacedLeg | null;
  levelToStore: string | null;
  failure: string | null;
}

const NO_LEVEL: LegOutcome = { placed: null, levelToStore: null, failure: null };

const readUnchangedPosition = async ({ wallet, client, symbol, positionAmt, positionSide }: PositionToProtect): Promise<FuturesPosition | null> => {
  const positions = await getPositions(client, { symbol, walletId: wallet.id });
  const current = positions.find((position) => position.symbol === symbol && position.positionSide === positionSide);
  return current && parseFloat(current.positionAmt) === positionAmt ? current : null;
};

const isOnTheClosingSideOfPrice = ({ leg, side, level, price }: { leg: ProtectionLeg; side: PositionSide; level: number; price: number }): boolean =>
  (leg === 'STOP_LOSS') === (side === 'LONG') ? level < price : level > price;

const placeLeg = async ({ leg, level, price, position }: {
  leg: ProtectionLeg;
  level: string | null;
  price: number;
  position: PositionToProtect;
}): Promise<LegOutcome> => {
  if (!level) return NO_LEVEL;

  const { wallet, symbol, side, positionAmt, executionId } = position;
  const triggerPrice = parseFloat(level);
  if (!isOnTheClosingSideOfPrice({ leg, side, level: triggerPrice, price })) {
    return { ...NO_LEVEL, failure: legFailure(leg, `its level ${triggerPrice} is on the wrong side of the current price ${price}`) };
  }

  try {
    const quantity = Math.abs(positionAmt);
    const order = leg === 'STOP_LOSS'
      ? await autoTradingService.createStopLossOrder(wallet, symbol, quantity, triggerPrice, side, 'FUTURES')
      : await autoTradingService.createTakeProfitOrder(wallet, symbol, quantity, triggerPrice, side, 'FUTURES');
    logger.info({ executionId, symbol, leg, level }, '[PositionSync] Placed protection of the order that opened the position');
    return {
      placed: { algoId: order.isAlgoOrder ? order.algoId ?? null : null, orderId: order.isAlgoOrder ? null : order.orderId ?? null, isAlgo: order.isAlgoOrder },
      levelToStore: level,
      failure: null,
    };
  } catch (error) {
    logger.error({ executionId, symbol, leg, error: serializeError(error) }, '[PositionSync] Failed to place protection of the order that opened the position');
    return { placed: null, levelToStore: level, failure: legFailure(leg, error) };
  }
};

export const processIntentOrderForAdoptedPosition = async (position: PositionToProtect): Promise<void> => {
  const { wallet, symbol, executionId } = position;
  try {
    const openingOrder = await findAppOrderThatOpened(position);
    if (!openingOrder) return;

    const currentPosition = await readUnchangedPosition(position);
    if (!currentPosition) {
      logger.warn({ walletId: wallet.id, executionId, symbol }, '[PositionSync] Adopted position changed while its opening order was read — no stop loss or take profit placed');
      return;
    }

    const price = parseFloat(currentPosition.markPrice);
    const stopLoss = await placeLeg({ leg: 'STOP_LOSS', level: openingOrder.stopLossIntent, price, position });
    const takeProfit = await placeLeg({ leg: 'TAKE_PROFIT', level: openingOrder.takeProfitIntent, price, position });

    const [stored] = await db.update(tradeExecutions).set({
      stopLoss: stopLoss.levelToStore ?? undefined,
      takeProfit: takeProfit.levelToStore ?? undefined,
      stopLossAlgoId: stopLoss.placed?.algoId ?? null,
      stopLossOrderId: stopLoss.placed?.orderId ?? null,
      takeProfitAlgoId: takeProfit.placed?.algoId ?? null,
      takeProfitOrderId: takeProfit.placed?.orderId ?? null,
      stopLossIsAlgo: stopLoss.placed?.isAlgo ?? false,
      takeProfitIsAlgo: takeProfit.placed?.isAlgo ?? false,
      updatedAt: new Date(),
    }).where(eq(tradeExecutions.id, executionId)).returning();
    if (stored) broadcastStoredExecution(stored);

    if (stopLoss.placed || takeProfit.placed) {
      await db.update(orders).set({
        ...(stopLoss.placed ? { stopLossIntent: null } : {}),
        ...(takeProfit.placed ? { takeProfitIntent: null } : {}),
      }).where(and(eq(orders.walletId, wallet.id), eq(orders.orderId, openingOrder.orderId)));
    }

    emitEntryProtectionFailures({
      walletId: wallet.id,
      positionId: executionId,
      symbol,
      failures: [stopLoss.failure, takeProfit.failure].filter((failure): failure is string => failure !== null),
    });
  } catch (intentError) {
    logger.error({ executionId, symbol, error: serializeError(intentError) }, '[PositionSync] Failed to process intent order for adopted position');
  }
};
