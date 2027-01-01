import { and, eq } from 'drizzle-orm';
import { db } from '../../src/db/index.js';
import { tradeExecutions, wallets, type TradeExecution, type Wallet } from '../../src/db/schema.js';
import { cancelAllSymbolOrders, closePosition, createBinanceFuturesClient, getPosition, isPaperWallet } from '../../src/services/binance/binance-futures-client.js';
import { cancelAllOpenProtectionOrdersOnExchange } from '../../src/services/protection/protection-orders.js';
import { checkBan, guardedCall } from '../utils/binance-script-guard.js';

type FuturesClient = ReturnType<typeof createBinanceFuturesClient>;

const quantityHeld = async (client: FuturesClient, symbol: string): Promise<number> => {
  const position = await guardedCall(() => getPosition(client, symbol));
  return position ? parseFloat(position.positionAmt) : 0;
};

const closeOnExchange = async (client: FuturesClient, symbol: string): Promise<void> => {
  const quantity = await quantityHeld(client, symbol);
  if (quantity === 0) {
    console.log('  No position on exchange');
    return;
  }
  await guardedCall(() => closePosition(client, symbol, String(quantity)));
  const left = await quantityHeld(client, symbol);
  if (left !== 0) throw new Error(`${left} still open on the exchange`);
  console.log(`  Closed position: ${quantity} @ market`);
};

const cancelOrders = async (wallet: Wallet, client: FuturesClient, symbol: string): Promise<void> => {
  try {
    await guardedCall(() => cancelAllOpenProtectionOrdersOnExchange({ wallet, symbol, marketType: 'FUTURES' }));
    console.log('  Cancelled protection orders');
  } catch (error) {
    console.log(`  Failed to cancel protection orders: ${error}`);
  }

  try {
    await guardedCall(() => cancelAllSymbolOrders(client, symbol));
    console.log('  Cancelled all remaining orders');
  } catch (error) {
    if (!String(error).includes('No orders')) console.log(`  Failed to cancel orders: ${error}`);
  }
};

const markClosed = async ({ id }: TradeExecution): Promise<void> => {
  const now = new Date();
  await db.update(tradeExecutions).set({
    status: 'closed',
    exitSource: 'MANUAL',
    exitReason: 'MANUAL_CLOSE',
    closedAt: now,
    updatedAt: now,
    stopLossAlgoId: null,
    stopLossOrderId: null,
    takeProfitAlgoId: null,
    takeProfitOrderId: null,
  }).where(and(eq(tradeExecutions.id, id), eq(tradeExecutions.status, 'open')));
  console.log(`  DB: closed execution ${id}`);
};

const closeSymbol = async (wallet: Wallet, client: FuturesClient, trades: [TradeExecution, ...TradeExecution[]]): Promise<boolean> => {
  const [{ symbol }] = trades;
  console.log(`--- ${symbol} ---`);
  checkBan();
  try {
    await closeOnExchange(client, symbol);
  } catch (error) {
    console.log(`  NOT closed, the trade and its protection stay as they are: ${error}\n`);
    return false;
  }
  await cancelOrders(wallet, client, symbol);
  for (const trade of trades) await markClosed(trade);
  console.log();
  return true;
};

const main = async (): Promise<void> => {
  const openTrades = await db.select().from(tradeExecutions)
    .where(and(eq(tradeExecutions.status, 'open'), eq(tradeExecutions.marketType, 'FUTURES')));
  console.log(`Found ${openTrades.length} open FUTURES execution(s)\n`);

  let refused = 0;
  for (const walletId of new Set(openTrades.map((trade) => trade.walletId))) {
    const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
    if (!wallet || isPaperWallet(wallet)) {
      console.log(`Skipping wallet ${walletId} (paper or not found)`);
      continue;
    }

    const client = createBinanceFuturesClient(wallet);
    const tradesOfWallet = openTrades.filter((trade) => trade.walletId === walletId);
    for (const symbol of new Set(tradesOfWallet.map((trade) => trade.symbol))) {
      const [first, ...others] = tradesOfWallet.filter((trade) => trade.symbol === symbol);
      if (first && !(await closeSymbol(wallet, client, [first, ...others]))) refused++;
    }
  }

  if (refused > 0) console.log(`${refused} symbol(s) could NOT be closed. Close them on the exchange or run this again.`);
  console.log('Run scripts/audit/startup-audit.ts --dry-run to verify.');
  process.exit(refused > 0 ? 1 : 0);
};

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
