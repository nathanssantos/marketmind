import { calculatePnl } from '@marketmind/utils';
import { and, eq, type SQL } from 'drizzle-orm';
import { orders, positions, wallets, type Position } from '../../db/schema';
import type { DatabaseType } from '../../db/client';
import { getBinanceFuturesDataService } from '../../services/binance/binance-futures-data';
import type { WalletSnapshot } from '../../services/wallets/wallet-snapshot';
import type { ButtonRequest, PaperButtonRequest } from './button-request';

type Writer = Pick<DatabaseType, 'update'>;

export interface PaperExit {
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  leverage: number;
  accumulatedFunding: number;
  grossPnl: number;
  totalFees: number;
  netPnl: number;
  pnlPercent: number;
}

export const isOpenPositionOf = ({ positionId, userId }: Pick<PaperButtonRequest, 'positionId' | 'userId'>): SQL | undefined =>
  and(eq(positions.id, positionId), eq(positions.userId, userId), eq(positions.status, 'open'));

export const readOpenPaperPosition = async (request: PaperButtonRequest): Promise<Position | undefined> => {
  const [position] = await request.db.select().from(positions).where(isOpenPositionOf(request)).limit(1);
  return position;
};

export const readMarkPrice = async (symbol: string): Promise<number | undefined> =>
  (await getBinanceFuturesDataService().getMarkPrice(symbol))?.markPrice;

export const paperExitAt = (markPrice: number | undefined, position: Position): PaperExit => {
  const entryPrice = parseFloat(position.entryPrice);
  const exitPrice = markPrice ?? parseFloat(position.currentPrice ?? position.entryPrice);
  const quantity = parseFloat(position.entryQty);
  const leverage = position.leverage ?? 1;
  const accumulatedFunding = parseFloat(position.accumulatedFunding ?? '0');
  const { grossPnl, totalFees, netPnl, pnlPercent } = calculatePnl({
    entryPrice,
    exitPrice,
    quantity,
    side: position.side,
    marketType: 'FUTURES',
    leverage,
    accumulatedFunding,
  });
  return { entryPrice, exitPrice, quantity, leverage, accumulatedFunding, grossPnl, totalFees, netPnl, pnlPercent };
};

export const markPaperPositionClosed = async (db: Writer, positionId: string, { exitPrice, netPnl, pnlPercent }: PaperExit): Promise<void> => {
  await db
    .update(positions)
    .set({
      status: 'closed',
      closedAt: new Date(),
      updatedAt: new Date(),
      currentPrice: exitPrice.toString(),
      pnl: netPnl.toString(),
      pnlPercent: pnlPercent.toString(),
    })
    .where(eq(positions.id, positionId));
};

export const addToPaperBalance = async (db: Writer, { wallet }: ButtonRequest, netPnl: number): Promise<WalletSnapshot> => {
  const balance = (parseFloat(wallet.currentBalance ?? '0') + netPnl).toString();
  await db
    .update(wallets)
    .set({ currentBalance: balance, totalWalletBalance: balance, updatedAt: new Date() })
    .where(eq(wallets.id, wallet.id));
  return { currentBalance: balance, totalWalletBalance: balance };
};

export const cancelWaitingPaperOrders = async ({ db, wallet, symbol }: ButtonRequest): Promise<void> => {
  await db
    .update(orders)
    .set({ status: 'CANCELED', updateTime: Date.now() })
    .where(and(eq(orders.walletId, wallet.id), eq(orders.symbol, symbol), eq(orders.status, 'NEW')));
};
