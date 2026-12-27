import type { PositionSide, ProtectionMode } from '@marketmind/types';
import type { Wallet } from '../../db/schema';
import { placeEntryProtection } from './entry-protection';

export interface TicketProtectionOfPositionAdd {
  wallet: Wallet;
  userId: string;
  symbol: string;
  side: PositionSide;
  addedQuantity: number;
  stopLoss?: string | null;
  takeProfit?: string | null;
  protectionMode: ProtectionMode;
}

export const applyTicketProtectionToPositionAdd = async (add: TicketProtectionOfPositionAdd): Promise<string[]> => {
  if (add.protectionMode !== 'INDEPENDENT') return [];

  const protection = await placeEntryProtection({
    wallet: add.wallet,
    userId: add.userId,
    symbol: add.symbol,
    side: add.side,
    quantity: add.addedQuantity,
    marketType: 'FUTURES',
    stopLoss: add.stopLoss,
    takeProfit: add.takeProfit,
    protectionMode: 'INDEPENDENT',
  });
  return protection.errors;
};
