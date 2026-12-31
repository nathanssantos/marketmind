import 'dotenv/config';
import { and, eq } from 'drizzle-orm';
import type { SymbolFilters } from '../../src/services/auto-trading/min-notional-filter';
import { getMinNotionalFilterService } from '../../src/services/auto-trading/min-notional-filter';
import { db } from '../../src/db';
import { orders, tradeExecutions, wallets, type TradeExecution, type Wallet } from '../../src/db/schema';
import { getWalletType } from '../../src/services/binance/binance-client';
import {
  createBinanceFuturesClient,
  getAccountInfo,
  getOpenAlgoOrders,
  getOpenOrders,
  getPositions,
} from '../../src/services/binance/binance-futures-client';
import {
  collectPendingEntryOrderIds,
  collectProtectionAlgoOrderIds,
  collectTicketOrderIds,
  findPendingEntryOnExchange,
  isAppOwnAlgoOrder,
  OPEN_ORDER_ROW_STATUS,
  protectionPriceMatchesExchange,
} from '../../src/services/order-sync/order-sync-matching';
import { checkBan, guardedCall } from '../utils/binance-script-guard';

type ExchangePosition = Awaited<ReturnType<typeof getPositions>>[number];
type RegularOrder = Awaited<ReturnType<typeof getOpenOrders>>[number];
type AlgoOrder = Awaited<ReturnType<typeof getOpenAlgoOrders>>[number];
type FiltersBySymbol = Map<string, SymbolFilters>;

interface AccountSnapshot {
  wallet: Wallet;
  positions: ExchangePosition[];
  regularOrders: RegularOrder[];
  algoOrders: AlgoOrder[];
  openTrades: TradeExecution[];
  pendingTrades: TradeExecution[];
}

interface ProtectionLeg {
  name: 'SL' | 'TP';
  price: string | null;
  algoId: string | null;
  orderId: string | null;
}

const LINE_LENGTH = 70;
const DOUBLE_LINE = '='.repeat(LINE_LENGTH);
const THIN_LINE = '-'.repeat(LINE_LENGTH);
const POSITION_ROW = '  %-12s  %-6s  %-15s  %-15s  %-10s';
const QUANTITY_TOLERANCE = 0.00001;
const BALANCE_TOLERANCE_USDT = 1;
const SHORT_ID_LENGTH = 8;
const NO_VALUE = '-';

const printSection = (title: string): void => {
  console.log(`\n${DOUBLE_LINE}`);
  console.log(`  ${title}`);
  console.log(DOUBLE_LINE);
};

const printIssues = (issues: string[], { whenNone, title }: { whenNone: string; title: string }): void => {
  if (issues.length === 0) {
    console.log(`\n  ${whenNone}`);
    return;
  }
  console.log(`\n  ${title}`);
  for (const issue of issues) console.log(`    ! ${issue}`);
};

const tradesWithStatus = (walletId: string, status: 'open' | 'pending'): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, status), eq(tradeExecutions.marketType, 'FUTURES')));

const signedSideOf = (quantity: number): string => {
  if (quantity === 0) return NO_VALUE;
  return quantity > 0 ? 'LONG' : 'SHORT';
};

const comparePosition = (symbol: string, exchange?: ExchangePosition, local?: TradeExecution): { status: string; issues: string[] } => {
  const exchangeQuantity = parseFloat(exchange?.positionAmt ?? '0');
  const exchangeSize = Math.abs(exchangeQuantity);
  const exchangeSide = signedSideOf(exchangeQuantity);

  if (!local) return { status: 'ONLY BINANCE', issues: [`${symbol}: position on Binance (${exchangeSide} ${exchangeSize}) but NOT in DB`] };
  const localQuantity = parseFloat(local.quantity);
  if (!exchange) return { status: 'ONLY DB', issues: [`${symbol}: position in DB (${local.side} ${localQuantity}) but NOT on Binance`] };

  const issues = [
    ...(Math.abs(exchangeSize - localQuantity) < QUANTITY_TOLERANCE ? [] : [`${symbol}: qty differs (binance=${exchangeSize}, db=${localQuantity})`]),
    ...(exchangeSide === local.side ? [] : [`${symbol}: side differs (binance=${exchangeSide}, db=${local.side})`]),
  ];
  return { status: issues.length === 0 ? 'OK' : 'MISMATCH', issues };
};

const sizeAndPrice = (quantity: string, price: string): string => `${Math.abs(parseFloat(quantity))} @ ${parseFloat(price).toFixed(4)}`;

const reportPositions = ({ positions, openTrades, pendingTrades }: AccountSnapshot): void => {
  printSection('1. POSITIONS COMPARISON');
  console.log(`\n  Binance: ${positions.length} open position(s)`);
  console.log(`  DB Open: ${openTrades.length} position(s)`);
  console.log(`  DB Pending: ${pendingTrades.length} order(s)`);

  const exchangeBySymbol = new Map(positions.map((position) => [position.symbol, position]));
  const localBySymbol = new Map(openTrades.map((trade) => [trade.symbol, trade]));
  const symbols = [...new Set([...exchangeBySymbol.keys(), ...localBySymbol.keys()])].sort();
  if (symbols.length === 0) return;

  console.log(`\n${POSITION_ROW}`, 'SYMBOL', 'SIDE', 'BINANCE QTY', 'DB QTY', 'STATUS');
  const issues = symbols.flatMap((symbol) => {
    const exchange = exchangeBySymbol.get(symbol);
    const local = localBySymbol.get(symbol);
    const comparison = comparePosition(symbol, exchange, local);
    console.log(
      POSITION_ROW,
      symbol,
      exchange ? signedSideOf(parseFloat(exchange.positionAmt)) : local?.side,
      exchange ? sizeAndPrice(exchange.positionAmt, exchange.entryPrice) : NO_VALUE,
      local ? sizeAndPrice(local.quantity, local.entryPrice) : NO_VALUE,
      comparison.status,
    );
    return comparison.issues;
  });
  printIssues(issues, { whenNone: 'All positions are in sync.', title: 'ISSUES FOUND:' });
};

const describeRegularOrder = ({ orderId, symbol, side, type, origQty, price, stopPrice, status }: RegularOrder): string =>
  `[${orderId}] ${symbol} ${side} ${type} qty=${origQty} price=${parseFloat(price) > 0 ? price : stopPrice} status=${status}`;

const describeAlgoOrder = ({ algoId, symbol, side, type, quantity, triggerPrice }: AlgoOrder): string =>
  `[algo:${algoId}] ${symbol} ${side} ${type} qty=${quantity} trigger=${triggerPrice ?? NO_VALUE}`;

const reportOrders = <Order>(orderList: Order[], kind: string, describe: (order: Order) => string, isKnown: (order: Order) => boolean): void => {
  console.log(`\n  ${orderList.length} ${kind} order(s) on Binance`);
  for (const order of orderList) console.log(`    ${describe(order)}`);

  const orphans = orderList.filter((order) => !isKnown(order)).map(describe);
  printIssues(orphans, { whenNone: `Every ${kind} order is known to the app.`, title: `ORPHAN ORDERS (on Binance but not in DB): ${orphans.length}` });
};

const reportRegularOrders = ({ regularOrders, openTrades, pendingTrades }: AccountSnapshot): void => {
  printSection('2. REGULAR OPEN ORDERS (LIMIT, STOP, etc.)');
  const knownIds = new Set([
    ...pendingTrades.map(({ entryOrderId }) => entryOrderId),
    ...openTrades.flatMap(({ entryOrderId, exitOrderId, stopLossOrderId, takeProfitOrderId }) => [entryOrderId, exitOrderId, stopLossOrderId, takeProfitOrderId]),
  ]);
  reportOrders(regularOrders, 'regular', describeRegularOrder, ({ orderId }) => knownIds.has(orderId));
};

const reportAlgoOrders = async ({ wallet, algoOrders, openTrades, pendingTrades, positions }: AccountSnapshot): Promise<void> => {
  printSection('3. ALGO ORDERS (STOP_MARKET, TAKE_PROFIT_MARKET)');
  const openOrderRows = await db
    .select({ orderId: orders.orderId, type: orders.type, status: orders.status })
    .from(orders)
    .where(and(eq(orders.walletId, wallet.id), eq(orders.status, OPEN_ORDER_ROW_STATUS)));
  const appOwnAlgoOrders = {
    protectionAlgoOrderIds: collectProtectionAlgoOrderIds(openTrades),
    pendingEntryOrderIds: collectPendingEntryOrderIds(pendingTrades),
    ticketOrderIds: collectTicketOrderIds(openOrderRows),
    symbolsWithPosition: new Set(positions.filter(({ positionAmt }) => parseFloat(positionAmt) !== 0).map(({ symbol }) => symbol)),
  };
  reportOrders(algoOrders, 'algo', describeAlgoOrder, (order) => isAppOwnAlgoOrder(order, appOwnAlgoOrders));
};

const issuesOfLeg = (symbol: string, { name, price, algoId, orderId }: ProtectionLeg, algoOrders: AlgoOrder[], tickSize: number | undefined): string[] => {
  if (!algoId) return price && !orderId ? [`${symbol} has ${name}=${price} in DB but no order ID (local-only ${name})`] : [];

  const placed = algoOrders.find((order) => order.symbol === symbol && order.algoId === algoId);
  if (!placed) return [`${symbol} ${name} algo:${algoId} in DB but NOT on Binance (may have been filled/cancelled)`];

  const storedPrice = parseFloat(price ?? '0');
  const exchangeTriggerPrice = parseFloat(placed.triggerPrice ?? '0');
  return protectionPriceMatchesExchange({ storedPrice, exchangeTriggerPrice, tickSize })
    ? []
    : [`${symbol} ${name} price mismatch: DB=${storedPrice}, Binance=${exchangeTriggerPrice}`];
};

const reportProtection = ({ openTrades, algoOrders }: AccountSnapshot, filtersBySymbol: FiltersBySymbol): void => {
  printSection('4. DB PROTECTION ORDERS vs BINANCE');
  const issues = openTrades.flatMap((trade) => {
    const { symbol, stopLoss, stopLossAlgoId, stopLossOrderId, takeProfit, takeProfitAlgoId, takeProfitOrderId } = trade;
    const legs: ProtectionLeg[] = [
      { name: 'SL', price: stopLoss, algoId: stopLossAlgoId, orderId: stopLossOrderId },
      { name: 'TP', price: takeProfit, algoId: takeProfitAlgoId, orderId: takeProfitOrderId },
    ];
    const tickSize = filtersBySymbol.get(symbol)?.tickSize;
    return [
      ...legs.flatMap((leg) => issuesOfLeg(symbol, leg, algoOrders, tickSize)),
      ...(stopLoss ?? takeProfit ? [] : [`${symbol} has NO protection orders at all`]),
    ];
  });
  printIssues(issues, { whenNone: 'All protection orders match.', title: `${issues.length} issue(s) found:` });
};

const describeExpiry = (expiresAt: Date | null): string => {
  if (!expiresAt) return 'never';
  return `${expiresAt.toISOString()}${expiresAt < new Date() ? ' (EXPIRED)' : ''}`;
};

const reportPendingEntries = ({ pendingTrades, regularOrders, algoOrders }: AccountSnapshot): void => {
  printSection('5. PENDING ORDERS IN DB');
  console.log(`\n  ${pendingTrades.length} pending order(s)`);
  for (const { id, symbol, side, limitEntryPrice, expiresAt, entryOrderId } of pendingTrades) {
    console.log(`    [${id.slice(0, SHORT_ID_LENGTH)}] ${symbol} ${side} limit=${limitEntryPrice ?? NO_VALUE} expires=${describeExpiry(expiresAt)}`);
    if (!entryOrderId) continue;

    const placed = findPendingEntryOnExchange({ entryOrderId, regularOrders, algoOrders });
    console.log(placed
      ? `      Entry order ${entryOrderId} found on Binance as ${placed.source} order: ${placed.status}`
      : `      ! Entry order ${entryOrderId} NOT found on Binance`);
  }
};

const reportBalance = (wallet: Wallet, exchangeBalance: string): void => {
  printSection('6. BALANCE COMPARISON');
  const stored = parseFloat(wallet.currentBalance ?? '0');
  const onExchange = parseFloat(exchangeBalance);
  const difference = Math.abs(stored - onExchange);
  console.log(`\n  DB Balance:      ${stored.toFixed(4)} USDT`);
  console.log(`  Binance Balance: ${onExchange.toFixed(4)} USDT`);
  console.log(`  Difference:      ${difference.toFixed(4)} USDT`);
  console.log(difference > BALANCE_TOLERANCE_USDT ? '  ! Balance is out of sync (diff > $1)' : '  Balance looks OK.');
};

const diagnoseWallet = async (wallet: Wallet, filtersBySymbol: FiltersBySymbol): Promise<void> => {
  const client = createBinanceFuturesClient(wallet);
  checkBan();
  const positions = await guardedCall(() => getPositions(client));
  const regularOrders = await guardedCall(() => getOpenOrders(client));
  const algoOrders = await guardedCall(() => getOpenAlgoOrders(client));
  const account = await guardedCall(() => getAccountInfo(client));
  const openTrades = await tradesWithStatus(wallet.id, 'open');
  const pendingTrades = await tradesWithStatus(wallet.id, 'pending');
  const snapshot: AccountSnapshot = { wallet, positions, regularOrders, algoOrders, openTrades, pendingTrades };

  console.log(`\nBinance Wallet Balance: ${account.totalWalletBalance} USDT`);
  console.log(`Binance Available: ${account.availableBalance} USDT`);
  console.log(`Binance Unrealized PnL: ${account.totalUnrealizedProfit} USDT`);

  reportPositions(snapshot);
  reportRegularOrders(snapshot);
  await reportAlgoOrders(snapshot);
  reportProtection(snapshot, filtersBySymbol);
  reportPendingEntries(snapshot);
  reportBalance(wallet, account.totalWalletBalance);
};

const main = async (): Promise<void> => {
  printSection('BINANCE FUTURES SYNC DIAGNOSTIC');
  console.log(`  Time: ${new Date().toISOString()}\n`);

  const futuresWallets = (await db.select().from(wallets)).filter(
    (wallet) => wallet.marketType === 'FUTURES' && wallet.apiKeyEncrypted && wallet.apiSecretEncrypted && getWalletType(wallet) !== 'paper',
  );
  if (futuresWallets.length === 0) {
    console.log('No live or testnet FUTURES wallets with API keys found.');
    return;
  }

  const filtersBySymbol = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
  if (filtersBySymbol.size === 0) {
    console.log('! Symbol tick sizes unavailable: SL/TP prices are compared exactly, not per tick.\n');
  }

  for (const wallet of futuresWallets) {
    console.log(THIN_LINE);
    console.log(`WALLET: ${wallet.name} (${wallet.id}) [${getWalletType(wallet)}]`);
    console.log(THIN_LINE);
    try {
      await diagnoseWallet(wallet, filtersBySymbol);
    } catch (error) {
      console.log(`\n  ERROR reading the account: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  printSection('DIAGNOSTIC COMPLETE');
};

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
