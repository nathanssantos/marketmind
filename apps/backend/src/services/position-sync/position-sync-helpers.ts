import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { OrphanedPositionEntry, UnknownPositionEntry, UpdatedPositionEntry } from '@marketmind/logger';
import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions } from '../../db/schema';
import type { TradeExecution, Wallet } from '../../db/schema';
import { autoTradingService } from '../auto-trading/auto-trading';
import { getPositions } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { findAppOrderThatOpened, type AdoptedPosition } from './position-opening-order';
import { sideOfPosition } from './position-sync-open-entries';
import { legFailure } from '../trading/entry-protection';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { findIntentOfPosition, openIntendedEntry } from '../trading/intended-entry';
import { emitEntryProtectionFailures } from '../user-stream/entry-protection-alert';
import { linkProtectionLeftUnlinked } from '../user-stream/unlinked-protection';
import { getWebSocketService } from '../websocket';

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
      ? await autoTradingService.createStopLossOrder({ wallet, symbol, quantity, stopLoss: triggerPrice, side, marketType: 'FUTURES' })
      : await autoTradingService.createTakeProfitOrder({ wallet, symbol, quantity, takeProfit: triggerPrice, side, marketType: 'FUTURES' });
    logger.info({ executionId, symbol, leg, level }, '[PositionSync] Placed protection of the order that opened the position');
    return {
      placed: { algoId: order.isAlgoOrder ? order.algoId : null, orderId: order.isAlgoOrder ? null : order.orderId, isAlgo: order.isAlgoOrder },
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

const hasOrderFor = (execution: TradeExecution, leg: ProtectionLeg): boolean =>
  leg === 'STOP_LOSS'
    ? !!(execution.stopLossAlgoId ?? execution.stopLossOrderId)
    : !!(execution.takeProfitAlgoId ?? execution.takeProfitOrderId);

const protectRecognisedEntry = async (position: PositionToProtect): Promise<void> => {
  const { wallet, symbol, executionId } = position;
  try {
    await linkProtectionLeftUnlinked({ getCachedWallet: () => Promise.resolve(wallet) }, executionId);
    const [execution] = await db.select().from(tradeExecutions).where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open'))).limit(1);
    const currentPosition = await readUnchangedPosition(position);
    if (!execution || !currentPosition) {
      logger.warn({ walletId: wallet.id, executionId, symbol }, '[PositionSync] Recognised position changed before its protection was placed');
      return;
    }

    const price = parseFloat(currentPosition.markPrice);
    const place = (leg: ProtectionLeg, level: string | null): Promise<LegOutcome> =>
      hasOrderFor(execution, leg) ? Promise.resolve(NO_LEVEL) : placeLeg({ leg, level, price, position });
    const stopLoss = await place('STOP_LOSS', execution.stopLoss);
    const takeProfit = await place('TAKE_PROFIT', execution.takeProfit);

    await db.update(tradeExecutions).set({
      ...(stopLoss.placed ? { stopLossAlgoId: stopLoss.placed.algoId, stopLossOrderId: stopLoss.placed.orderId, stopLossIsAlgo: stopLoss.placed.isAlgo } : {}),
      ...(takeProfit.placed ? { takeProfitAlgoId: takeProfit.placed.algoId, takeProfitOrderId: takeProfit.placed.orderId, takeProfitIsAlgo: takeProfit.placed.isAlgo } : {}),
      updatedAt: new Date(),
    }).where(eq(tradeExecutions.id, executionId));

    emitEntryProtectionFailures({
      walletId: wallet.id,
      positionId: executionId,
      symbol,
      failures: [stopLoss.failure, takeProfit.failure].filter((failure): failure is string => failure !== null),
    });
  } catch (error) {
    logger.error({ executionId, symbol, error: serializeError(error) }, '[PositionSync] Failed to protect a recognised position');
  }
};

export const takeIntendedEntry = async ({ wallet, client, position }: { wallet: Wallet; client: USDMClient; position: FuturesPosition }): Promise<boolean> => {
  const { symbol } = position;
  const held = {
    wallet, walletId: wallet.id, client, symbol, side: sideOfPosition(position),
    positionAmt: parseFloat(position.positionAmt), positionSide: position.positionSide,
  };
  const intent = await findIntentOfPosition(held);
  if (intent.state !== 'FOUND') return intent.state === 'NOT_READ';

  const opened = await openIntendedEntry({
    clientOrderId: intent.clientOrderId,
    entryOrderId: intent.entryOrderId,
    entryPrice: parseFloat(position.entryPrice),
    quantity: Math.abs(held.positionAmt),
    leverage: position.leverage || 1,
    liquidationPrice: position.liquidationPrice,
  });
  if (!opened) return true;

  logger.warn({ walletId: wallet.id, symbol, executionId: opened.id, setupType: opened.setupType }, '[PositionSync] Position recognised as an automatic entry that was sent and not stored');
  await protectRecognisedEntry({ ...held, executionId: opened.id });
  getWebSocketService()?.emitPositionUpdate(wallet.id, opened);
  return true;
};
