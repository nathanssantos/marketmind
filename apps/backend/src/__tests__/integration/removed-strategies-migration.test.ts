import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeWatchers, autoTradingConfig, tradingProfiles } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradingProfile, createTestWallet } from '../helpers/test-fixtures';

vi.mock('../../services/exchange-stream-factory', () => ({
  getKlineStreamService: async () => ({ subscribe: async () => undefined, unsubscribe: () => undefined }),
}));

vi.mock('../../services/klines/kline-prefetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/klines/kline-prefetch')>()),
  prefetchKlines: async () => ({ success: true, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: true }),
}));

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.resolve(CURRENT_DIR, '../../db/migrations');
const BUILTIN_STRATEGIES_FOLDER = path.resolve(CURRENT_DIR, '../../../strategies/builtin');
const DATA_MIGRATION_SUFFIX = '_drop_removed_strategies.sql';
const STATEMENT_BREAKPOINT = '--> statement-breakpoint';
const REMOVED_STRATEGY_COUNT = 88;
const MIXED_SETUPS = ['my-own-strategy', 'golden-cross-sma', 'hull-ma-trend', 'nr7-breakout', 'breakout-retest'];
const MIXED_SETUPS_KEPT = ['my-own-strategy', 'hull-ma-trend', 'breakout-retest'];

const dataMigrationStatements = (): string[] => {
  const fileName = readdirSync(MIGRATIONS_FOLDER).find((name) => name.endsWith(DATA_MIGRATION_SUFFIX));
  if (!fileName) throw new Error(`No migration file ends with ${DATA_MIGRATION_SUFFIX}`);
  return readFileSync(path.join(MIGRATIONS_FOLDER, fileName), 'utf8')
    .split(STATEMENT_BREAKPOINT)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
};

const idsDroppedBy = (statement: string): string[] => {
  const list = /ARRAY\[([^\]]+)\]/.exec(statement)?.[1] ?? '';
  return [...list.matchAll(/'([^']+)'/g)].map((match) => match[1] ?? '');
};

const runDataMigration = async (): Promise<void> => {
  const db = getTestDatabase();
  for (const statement of dataMigrationStatements()) await db.execute(sql.raw(statement));
};

const openWallet = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  const caller = createAuthenticatedCaller(user, session);
  await caller.autoTrading.getConfig({ walletId: wallet.id });
  return { caller, userId: user.id, walletId: wallet.id };
};

const storeWalletSetups = (walletId: string, enabledSetupTypes: string) =>
  getTestDatabase().update(autoTradingConfig).set({ enabledSetupTypes }).where(eq(autoTradingConfig.walletId, walletId));

const storedWalletConfig = async (walletId: string) => {
  const [stored] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, walletId));
  if (!stored) throw new Error(`Wallet ${walletId} has no config`);
  return stored;
};

const storedProfile = async (profileId: string) => {
  const [stored] = await getTestDatabase().select().from(tradingProfiles).where(eq(tradingProfiles.id, profileId));
  if (!stored) throw new Error(`Profile ${profileId} does not exist`);
  return stored;
};

describe('removed strategies migration', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  it('drops the same 88 strategies from both tables and none that still ships', () => {
    const [fromProfiles = [], fromConfigs = []] = dataMigrationStatements().map(idsDroppedBy);
    const shipped = readdirSync(BUILTIN_STRATEGIES_FOLDER).map((file) => path.basename(file, '.pine'));

    expect(new Set(fromProfiles).size).toBe(REMOVED_STRATEGY_COUNT);
    expect(fromConfigs).toEqual(fromProfiles);
    expect(fromProfiles.filter((id) => shipped.includes(id))).toEqual([]);
  });

  it('drops only the removed strategies from a trading profile and keeps the order of the rest', async () => {
    const { userId } = await openWallet();
    const profile = await createTestTradingProfile({ userId, enabledSetupTypes: MIXED_SETUPS });
    const before = await storedProfile(profile.id);

    await runDataMigration();

    expect(await storedProfile(profile.id)).toEqual({ ...before, enabledSetupTypes: JSON.stringify(MIXED_SETUPS_KEPT) });
  });

  it('drops only the removed strategies from a wallet config and keeps the order of the rest', async () => {
    const { walletId } = await openWallet();
    await storeWalletSetups(walletId, JSON.stringify(MIXED_SETUPS));
    const before = await storedWalletConfig(walletId);

    await runDataMigration();

    expect(await storedWalletConfig(walletId)).toEqual({ ...before, enabledSetupTypes: JSON.stringify(MIXED_SETUPS_KEPT) });
  });

  it('gives the same result when it runs twice', async () => {
    const { walletId } = await openWallet();
    await storeWalletSetups(walletId, JSON.stringify(MIXED_SETUPS));

    await runDataMigration();
    const afterFirstRun = await storedWalletConfig(walletId);
    await runDataMigration();

    expect(await storedWalletConfig(walletId)).toEqual(afterFirstRun);
  });

  it('leaves a list without removed strategies as it was written', async () => {
    const { walletId } = await openWallet();
    const writtenWithSpaces = '["hull-ma-trend", "my-own-strategy"]';
    await storeWalletSetups(walletId, writtenWithSpaces);

    await runDataMigration();

    expect((await storedWalletConfig(walletId)).enabledSetupTypes).toBe(writtenWithSpaces);
  });

  it('skips a value that is not a list instead of failing', async () => {
    const { walletId } = await openWallet();
    const broken = 'golden-cross-sma';
    await storeWalletSetups(walletId, broken);

    await runDataMigration();

    expect((await storedWalletConfig(walletId)).enabledSetupTypes).toBe(broken);
  });

  it('leaves a list with only removed strategies empty, and the app reads it', async () => {
    const { caller, userId, walletId } = await openWallet();
    const profile = await createTestTradingProfile({ userId, enabledSetupTypes: ['golden-cross-sma', 'nr7-breakout'] });
    await storeWalletSetups(walletId, JSON.stringify(['golden-cross-sma']));

    await runDataMigration();

    expect((await caller.autoTrading.getConfig({ walletId })).enabledSetupTypes).toEqual([]);
    const profiles = await caller.tradingProfiles.list();
    expect(profiles.find(({ id }) => id === profile.id)?.enabledSetupTypes).toEqual([]);
  });

  it('shows no watcher at the next start for a wallet left without strategies', async () => {
    const { caller, userId, walletId } = await openWallet();
    await storeWalletSetups(walletId, JSON.stringify(['golden-cross-sma']));
    await getTestDatabase().update(autoTradingConfig).set({ isEnabled: true }).where(eq(autoTradingConfig.walletId, walletId));
    await getTestDatabase().insert(activeWatchers).values({
      id: `${walletId}-BTCUSDT-1h-FUTURES`, userId, walletId, symbol: 'BTCUSDT', interval: '1h', marketType: 'FUTURES', isManual: true, startedAt: new Date(),
    });

    await runDataMigration();
    await autoTradingScheduler.restoreWatchersFromDb();

    expect(await caller.autoTrading.getWatcherStatus({ walletId })).toEqual({ active: false, watchers: 0, activeWatchers: [], persistedWatchers: 0 });
  });
});
