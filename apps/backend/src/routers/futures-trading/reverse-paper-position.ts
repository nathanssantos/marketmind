import { calculateLiquidationPrice } from '@marketmind/types';
import { positions } from '../../db/schema';
import { logger } from '../../logging/logger';
import { oppositeOf } from '../../services/trading/paper-fill';
import { generateEntityId } from '../../utils/id';
import { notFound } from '../../utils/trpc-errors';
import { listTradesOfTheButton, type ReversedPosition, type PaperButtonRequest } from './button-request';
import { addToPaperBalance, cancelWaitingPaperOrders, isOpenPositionOf, markPaperPositionClosed, paperExitAt, readMarkPrice } from './paper-position';

export const reversePaperPosition = async (request: PaperButtonRequest): Promise<ReversedPosition> => {
  const { db, userId, wallet, symbol, positionId } = request;
  const markPrice = await readMarkPrice(symbol);
  await cancelWaitingPaperOrders(request);

  const reversed = await db.transaction(async (tx) => {
    const [position] = await tx.select().from(positions).where(isOpenPositionOf(request)).for('update').limit(1);
    if (!position) throw notFound('Position');

    const exit = paperExitAt(markPrice, position);
    const { exitPrice, quantity, leverage, netPnl } = exit;
    await markPaperPositionClosed(tx, positionId, exit);

    const newSide = oppositeOf(position.side);
    const newPositionId = generateEntityId();
    await tx.insert(positions).values({
      id: newPositionId,
      userId,
      walletId: wallet.id,
      symbol: position.symbol,
      side: newSide,
      entryPrice: exitPrice.toString(),
      entryQty: position.entryQty,
      currentPrice: exitPrice.toString(),
      status: 'open',
      marketType: 'FUTURES',
      leverage,
      marginType: position.marginType,
      liquidationPrice: calculateLiquidationPrice({ entryPrice: exitPrice, quantity, leverage, side: newSide }).toString(),
      accumulatedFunding: '0',
    });

    const walletSnapshot = await addToPaperBalance(tx, request, netPnl);
    return { newPositionId, newSide, netPnl, symbol: position.symbol, oldSide: position.side, exitPrice, walletSnapshot };
  });

  const { newPositionId, newSide, netPnl, oldSide, exitPrice, walletSnapshot } = reversed;
  logger.info(
    { positionId, newPositionId, symbol: reversed.symbol, oldSide, newSide, exitPrice, closedPnl: netPnl.toFixed(4) },
    'Paper futures position reversed',
  );

  return {
    success: true,
    closedPnl: netPnl,
    newPositionId,
    newSide,
    walletId: wallet.id,
    openExecutions: await listTradesOfTheButton(request),
    walletSnapshot,
  };
};
