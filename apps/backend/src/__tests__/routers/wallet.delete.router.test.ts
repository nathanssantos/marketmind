import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  incomeEvents,
  mcpTradingAudit,
  positions,
  scalpingConfig,
  signalSuggestions,
  symbolTrailingStopOverrides,
  tradeExecutions,
  wallets,
} from '../../db/schema';
import type { User, Wallet } from '../../db/schema';
import { recordExitOrder } from '../../services/trading/exit-order-record';
import { generateEntityId } from '../../utils/id';
import { fakeBinance } from '../helpers/fake-binance-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import type { TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import {
  createAuthenticatedUser,
  createTestActiveWatcher,
  createTestAutoTradingConfig,
  createTestOrder,
  createTestTradeExecution,
  createTestWallet,
} from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

const TABLES_WITH_WALLET_ROWS = [
  'orders',
  'positions',
  'trade_executions',
  'active_watchers',
  'auto_trading_config',
  'income_events',
  'scalping_config',
  'signal_suggestions',
  'symbol_trailing_stop_overrides',
] as const;

type WalletTable = (typeof TABLES_WITH_WALLET_ROWS)[number];
type WalletRows = Record<WalletTable, unknown[]>;

const SYMBOL = 'BTCUSDT';

let nextOrderNumber = 4_071_000_000;
const newOrderId = (): string => String(nextOrderNumber++);

const rowsOf = async (walletId: string): Promise<WalletRows> => {
  const db = getTestDatabase();
  const entries = await Promise.all(
    TABLES_WITH_WALLET_ROWS.map(async (table) => {
      const result = await db.execute(sql`SELECT * FROM ${sql.identifier(table)} WHERE wallet_id = ${walletId} ORDER BY 1`);
      return [table, result.rows] as const;
    }),
  );
  return Object.fromEntries(entries) as WalletRows;
};

const rowCountsOf = (rows: WalletRows): Record<WalletTable, number> =>
  Object.fromEntries(TABLES_WITH_WALLET_ROWS.map((table) => [table, rows[table].length])) as Record<WalletTable, number>;

const walletRowOf = async (walletId: string) =>
  getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));

const recordFilledExitOrder = async (wallet: Wallet, orderId: string): Promise<void> =>
  recordExitOrder({
    wallet,
    marketType: 'FUTURES',
    order: {
      orderId,
      symbol: SYMBOL,
      side: 'SELL',
      type: 'MARKET',
      status: 'FILLED',
      avgPrice: '51000',
      origQty: '0.01',
      executedQty: '0.01',
      reduceOnly: true,
    },
  });

const closedTrade = async (wallet: Wallet, orderIds: { entryOrderId?: string; exitOrderId?: string }) => {
  const execution = await createTestTradeExecution({ userId: wallet.userId, walletId: wallet.id, status: 'closed' });
  await getTestDatabase().update(tradeExecutions).set(orderIds).where(eq(tradeExecutions.id, execution.id));
  return execution;
};

const liveFuturesWallet = async (user: User, name: string): Promise<Wallet> =>
  createTestWallet({ userId: user.id, name, walletType: 'live', marketType: 'FUTURES' });

const tradedWalletWithSettings = async (user: User, name: string): Promise<Wallet> => {
  const db = getTestDatabase();
  const wallet = await liveFuturesWallet(user, name);
  const owner = { userId: user.id, walletId: wallet.id };
  const entryOrderId = newOrderId();
  const exitOrderId = newOrderId();

  await createTestOrder({ ...owner, orderId: entryOrderId });
  await recordFilledExitOrder(wallet, exitOrderId);
  const execution = await closedTrade(wallet, { entryOrderId, exitOrderId });
  await db.insert(positions).values({ ...owner, id: generateEntityId(), symbol: SYMBOL, side: 'LONG', entryPrice: '50000', entryQty: '0.01' });
  await createTestActiveWatcher(owner);
  await createTestAutoTradingConfig(owner);
  await db.insert(incomeEvents).values({ ...owner, binanceTranId: nextOrderNumber++, incomeType: 'REALIZED_PNL', amount: '10', asset: 'USDT', incomeTime: new Date() });
  await db.insert(scalpingConfig).values({ ...owner, id: generateEntityId() });
  await db.insert(signalSuggestions).values({ ...owner, id: generateEntityId(), symbol: SYMBOL, interval: '1h', side: 'LONG', setupType: 'manual', entryPrice: '50000', tradeExecutionId: execution.id });
  await db.insert(symbolTrailingStopOverrides).values({ walletId: wallet.id, symbol: SYMBOL });

  return wallet;
};

const ROWS_OF_A_TRADED_WALLET_WITH_SETTINGS: Record<WalletTable, number> = {
  orders: 2,
  positions: 1,
  trade_executions: 1,
  active_watchers: 1,
  auto_trading_config: 1,
  income_events: 1,
  scalping_config: 1,
  signal_suggestions: 1,
  symbol_trailing_stop_overrides: 1,
};

const NO_ROWS: Record<WalletTable, number> = {
  orders: 0,
  positions: 0,
  trade_executions: 0,
  active_watchers: 0,
  auto_trading_config: 0,
  income_events: 0,
  scalping_config: 0,
  signal_suggestions: 0,
  symbol_trailing_stop_overrides: 0,
};

describe('wallet.delete', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await getTestDatabase().delete(scalpingConfig);
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    fakeBinance.reset();
    await getTestDatabase().delete(scalpingConfig);
    await cleanupTables();
  });

  it('deletes a wallet whose closed trade references the exit order stored for it', async () => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await liveFuturesWallet(user, 'Closed trade');
    const exitOrderId = newOrderId();
    await recordFilledExitOrder(wallet, exitOrderId);
    await closedTrade(wallet, { exitOrderId });

    const result = await createAuthenticatedCaller(user, session).wallet.delete({ id: wallet.id });

    expect(result).toEqual({ success: true });
    expect(await walletRowOf(wallet.id)).toHaveLength(0);
    expect(rowCountsOf(await rowsOf(wallet.id))).toEqual(NO_ROWS);
  });

  it('deletes a wallet whose trade references the entry order stored for it', async () => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await liveFuturesWallet(user, 'Entry order');
    const entryOrderId = newOrderId();
    await createTestOrder({ userId: user.id, walletId: wallet.id, orderId: entryOrderId });
    await closedTrade(wallet, { entryOrderId });

    const result = await createAuthenticatedCaller(user, session).wallet.delete({ id: wallet.id });

    expect(result).toEqual({ success: true });
    expect(await walletRowOf(wallet.id)).toHaveLength(0);
    expect(rowCountsOf(await rowsOf(wallet.id))).toEqual(NO_ROWS);
  });

  it('removes every row of the wallet and keeps its agent audit trail without the wallet', async () => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await tradedWalletWithSettings(user, 'Everything');
    await getTestDatabase().insert(mcpTradingAudit).values({ userId: user.id, walletId: wallet.id, tool: 'trading_place_order', status: 'success' });
    expect(rowCountsOf(await rowsOf(wallet.id))).toEqual(ROWS_OF_A_TRADED_WALLET_WITH_SETTINGS);

    await createAuthenticatedCaller(user, session).wallet.delete({ id: wallet.id });

    expect(await walletRowOf(wallet.id)).toHaveLength(0);
    expect(rowCountsOf(await rowsOf(wallet.id))).toEqual(NO_ROWS);
    const auditTrail = await getTestDatabase().select().from(mcpTradingAudit).where(eq(mcpTradingAudit.userId, user.id));
    expect(auditTrail).toHaveLength(1);
    expect(auditTrail[0]?.walletId).toBeNull();
  });

  it('leaves the rows of every other wallet exactly as they were', async () => {
    const { user, session } = await createAuthenticatedUser({ email: 'owner@test.com' });
    const { user: otherUser } = await createAuthenticatedUser({ email: 'other@test.com' });
    const deleted = await tradedWalletWithSettings(user, 'Deleted');
    const sibling = await tradedWalletWithSettings(user, 'Sibling');
    const foreign = await tradedWalletWithSettings(otherUser, 'Foreign');
    const before = {
      sibling: { wallet: await walletRowOf(sibling.id), rows: await rowsOf(sibling.id) },
      foreign: { wallet: await walletRowOf(foreign.id), rows: await rowsOf(foreign.id) },
    };
    expect(rowCountsOf(before.sibling.rows)).toEqual(ROWS_OF_A_TRADED_WALLET_WITH_SETTINGS);
    expect(rowCountsOf(before.foreign.rows)).toEqual(ROWS_OF_A_TRADED_WALLET_WITH_SETTINGS);

    await createAuthenticatedCaller(user, session).wallet.delete({ id: deleted.id });

    expect(await walletRowOf(deleted.id)).toHaveLength(0);
    expect({
      sibling: { wallet: await walletRowOf(sibling.id), rows: await rowsOf(sibling.id) },
      foreign: { wallet: await walletRowOf(foreign.id), rows: await rowsOf(foreign.id) },
    }).toEqual(before);
  });

  it('keeps an order of another wallet that a trade of the deleted wallet references', async () => {
    const { user, session } = await createAuthenticatedUser();
    const deleted = await liveFuturesWallet(user, 'Deleted');
    const sibling = await liveFuturesWallet(user, 'Sibling');
    const sharedOrderId = newOrderId();
    await recordFilledExitOrder(sibling, sharedOrderId);
    await closedTrade(deleted, { exitOrderId: sharedOrderId });
    const siblingRowsBefore = await rowsOf(sibling.id);
    expect(siblingRowsBefore.orders).toHaveLength(1);

    await createAuthenticatedCaller(user, session).wallet.delete({ id: deleted.id });

    expect(await walletRowOf(deleted.id)).toHaveLength(0);
    expect(await rowsOf(sibling.id)).toEqual(siblingRowsBefore);
  });

  it('removes nothing when an order of the wallet is still referenced by a trade of another wallet', async () => {
    const { user, session } = await createAuthenticatedUser();
    const kept = await tradedWalletWithSettings(user, 'Cannot be deleted');
    const sibling = await liveFuturesWallet(user, 'Sibling');
    const sharedOrderId = newOrderId();
    await recordFilledExitOrder(kept, sharedOrderId);
    await closedTrade(sibling, { exitOrderId: sharedOrderId });
    const before = {
      kept: { wallet: await walletRowOf(kept.id), rows: await rowsOf(kept.id) },
      sibling: { wallet: await walletRowOf(sibling.id), rows: await rowsOf(sibling.id) },
    };
    expect(before.kept.rows.trade_executions).toHaveLength(1);

    await expect(createAuthenticatedCaller(user, session).wallet.delete({ id: kept.id })).rejects.toThrow();

    expect({
      kept: { wallet: await walletRowOf(kept.id), rows: await rowsOf(kept.id) },
      sibling: { wallet: await walletRowOf(sibling.id), rows: await rowsOf(sibling.id) },
    }).toEqual(before);
  });

  describe('a wallet the app still trades on', () => {
    const walletOfType = async (user: User, walletType: 'live' | 'testnet' | 'paper'): Promise<Wallet> =>
      createTestWallet({
        userId: user.id,
        name: walletType,
        walletType,
        marketType: 'FUTURES',
        ...(walletType === 'paper' ? {} : { apiKey: `${walletType}-key`, apiSecret: `${walletType}-secret` }),
      });

    const expectRefusedWithEverythingKept = async (caller: TestCaller, wallet: Wallet): Promise<void> => {
      const before = { wallet: await walletRowOf(wallet.id), rows: await rowsOf(wallet.id) };

      await expect(caller.wallet.delete({ id: wallet.id })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
      });

      expect(before.wallet).toHaveLength(1);
      expect({ wallet: await walletRowOf(wallet.id), rows: await rowsOf(wallet.id) }).toEqual(before);
    };

    it.each(['open', 'pending'] as const)('refuses to delete a live wallet that has a trade %s and keeps every row', async (status) => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await walletOfType(user, 'live');
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status });

      await expectRefusedWithEverythingKept(createAuthenticatedCaller(user, session), wallet);
    });

    it.each(['NEW', 'PARTIALLY_FILLED'] as const)('refuses to delete a live wallet whose only activity is an order resting as %s', async (status) => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await walletOfType(user, 'live');
      await createTestOrder({ userId: user.id, walletId: wallet.id, orderId: newOrderId(), type: 'LIMIT', status });

      await expectRefusedWithEverythingKept(createAuthenticatedCaller(user, session), wallet);
    });

    it('deletes a live wallet whose trades are closed or cancelled and whose orders are settled', async () => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await walletOfType(user, 'live');
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'closed' });
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'cancelled' });
      for (const status of ['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED']) {
        await createTestOrder({ userId: user.id, walletId: wallet.id, orderId: newOrderId(), status });
      }

      const result = await createAuthenticatedCaller(user, session).wallet.delete({ id: wallet.id });

      expect(result).toEqual({ success: true });
      expect(await walletRowOf(wallet.id)).toHaveLength(0);
    });

    it.each(['paper', 'testnet'] as const)('deletes a %s wallet that has an open trade and a resting order', async (walletType) => {
      const { user, session } = await createAuthenticatedUser();
      const wallet = await walletOfType(user, walletType);
      await createTestTradeExecution({ userId: user.id, walletId: wallet.id, status: 'open' });
      await createTestOrder({ userId: user.id, walletId: wallet.id, orderId: newOrderId(), type: 'LIMIT', status: 'NEW' });

      const result = await createAuthenticatedCaller(user, session).wallet.delete({ id: wallet.id });

      expect(result).toEqual({ success: true });
      expect(await walletRowOf(wallet.id)).toHaveLength(0);
      expect(rowCountsOf(await rowsOf(wallet.id))).toEqual(NO_ROWS);
    });

    it('answers not found for a live wallet of another user, with or without open trades', async () => {
      const { user: owner } = await createAuthenticatedUser({ email: 'owner@test.com' });
      const { user: stranger, session: strangerSession } = await createAuthenticatedUser({ email: 'stranger@test.com' });
      const wallet = await walletOfType(owner, 'live');
      await createTestTradeExecution({ userId: owner.id, walletId: wallet.id, status: 'open' });

      await expect(createAuthenticatedCaller(stranger, strangerSession).wallet.delete({ id: wallet.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });

      expect(await walletRowOf(wallet.id)).toHaveLength(1);
    });
  });
});
