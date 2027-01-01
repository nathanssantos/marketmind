import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { sideOfPosition } from '../position-sync/position-sync-open-entries';
import { MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY as MAX_CYCLES_WAITING_FOR_POSITION_SYNC } from '../position-sync/position-sync-pending-entries';

const QUANTITY_TOLERANCE = 0.00001;

export interface ReducedPosition {
  symbol: string;
  side: PositionSide;
}

export const findReducedPositions = (
  openTrades: readonly Pick<TradeExecution, 'symbol' | 'side' | 'quantity'>[],
  positions: readonly FuturesPosition[],
): ReducedPosition[] =>
  positions.flatMap((position) => {
    const { symbol } = position;
    const side = sideOfPosition(position);
    const quantityOnExchange = Math.abs(parseFloat(position.positionAmt));
    const tradesOnSide = openTrades.filter((trade) => trade.symbol === symbol && trade.side === side);
    const quantityOnTrades = tradesOnSide.reduce((total, trade) => total + parseFloat(trade.quantity), 0);
    const wasReduced = quantityOnExchange > 0 && tradesOnSide.length > 1 && quantityOnTrades - quantityOnExchange > QUANTITY_TOLERANCE;
    return wasReduced ? [{ symbol, side }] : [];
  });

export const belongsToReducedPosition = (
  trade: Pick<TradeExecution, 'symbol' | 'side'>,
  reducedPositions: readonly ReducedPosition[],
): boolean => reducedPositions.some(({ symbol, side }) => trade.symbol === symbol && trade.side === side);

export class ReducedPositionWaits {
  private readonly cyclesByWallet = new Map<string, Map<string, number>>();

  count(walletId: string, reducedPositions: readonly ReducedPosition[]): void {
    const previousCycles = this.cyclesByWallet.get(walletId);
    const cycles = new Map<string, number>();
    for (const { symbol, side } of reducedPositions) {
      const key = `${symbol}:${side}`;
      const cyclesWaited = (previousCycles?.get(key) ?? 0) + 1;
      cycles.set(key, cyclesWaited);
      if (cyclesWaited === MAX_CYCLES_WAITING_FOR_POSITION_SYNC) {
        logger.warn(
          { walletId, symbol, side, cyclesWaited },
          '[OrderSync] Open trades still add up to more than the position — their stops and targets stay unchecked until position sync corrects them',
        );
      }
    }
    this.cyclesByWallet.set(walletId, cycles);
  }
}
