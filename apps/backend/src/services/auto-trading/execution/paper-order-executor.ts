import type { TradingSetup } from '@marketmind/types';
import type { Wallet } from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { positionMonitorService } from '../../position-monitor';
import type { ActiveWatcher } from '../types';
import { log } from '../utils';

export interface PaperOrderResult {
  actualEntryPrice: number;
  actualQuantity: number;
}

interface PaperEntry {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  wallet: Wallet;
  quantity: number;
  expectedEntryWithSlippage: number;
}

const readPaperEntryPrice = async ({ watcher, setup, wallet, expectedEntryWithSlippage }: PaperEntry): Promise<number> => {
  const { entryPrice: setupPrice } = setup;
  try {
    const marketPrice = await positionMonitorService.getCurrentPrice(watcher.symbol, watcher.marketType);
    log('> PAPER TRADING - Using current market price', { walletType: wallet.walletType, setupPrice, orderType: 'MARKET' });

    if (!marketPrice) {
      log('! No live price available, using setup price with slippage', { setupPrice, priceUsed: expectedEntryWithSlippage });
      return expectedEntryWithSlippage;
    }

    const difference = `${((marketPrice - setupPrice) / setupPrice * 100).toFixed(2)}%`;
    log('✓ Using live market price for paper trading', { setupPrice, marketPrice, difference });
    return marketPrice;
  } catch (priceError) {
    log('! Failed to get market price, using setup price with slippage', { error: serializeError(priceError) });
    return expectedEntryWithSlippage;
  }
};

export const executePaperOrder = async (entry: PaperEntry): Promise<PaperOrderResult> => ({
  actualEntryPrice: await readPaperEntryPrice(entry),
  actualQuantity: entry.quantity,
});
