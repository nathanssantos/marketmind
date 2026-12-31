import { getPosition } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { takeIntendedEntry } from '../position-sync/position-sync-helpers';
import { isAutomaticEntryInProgress } from '../trading/automatic-entry-claims';
import { isIntendedEntry } from '../trading/intended-entry';
import type { UserStreamContext } from './types';

interface ReportedEntry {
  ctx: UserStreamContext;
  walletId: string;
  symbol: string;
  clientOrderId: string;
}

export const handleIntendedEntryFill = async ({ ctx, walletId, symbol, clientOrderId }: ReportedEntry): Promise<boolean> => {
  if (isAutomaticEntryInProgress({ walletId, symbol }) || !(await isIntendedEntry(clientOrderId))) return false;
  try {
    const wallet = await ctx.getCachedWallet(walletId);
    const client = ctx.connections.get(walletId)?.apiClient;
    const position = client && await getPosition(client, symbol);
    return !!wallet && !!position && await takeIntendedEntry({ wallet, client, position });
  } catch (error) {
    logger.warn({ walletId, symbol, clientOrderId, error: serializeError(error) }, '[FuturesUserStream] Filled automatic entry could not be opened, left to the position sync');
    return true;
  }
};
