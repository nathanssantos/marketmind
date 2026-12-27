import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRAILING_STOP_USER_DEFAULTS } from '@marketmind/types';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { autoTradingConfig, symbolTrailingStopOverrides, tradingProfiles } from '../../db/schema';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradingProfile, createTestWallet } from '../helpers/test-fixtures';

const MIGRATIONS_FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../db/migrations');
const DATA_MIGRATION_SUFFIX = '_trailing_short_default_rows.sql';
const STATEMENT_BREAKPOINT = '--> statement-breakpoint';
const SYMBOL = 'BTCUSDT';
const OLD_FACTORY_SHORT_LEVEL = '1.272';
const CHOSEN_SHORT_LEVEL = '1.5';
const CHOSEN_LONG_LEVEL = '0.75';
const NEW_SHORT_LEVEL = TRAILING_STOP_USER_DEFAULTS.trailingActivationPercentShort;

const dataMigrationStatements = (): string[] => {
  const fileName = readdirSync(MIGRATIONS_FOLDER).find((name) => name.endsWith(DATA_MIGRATION_SUFFIX));
  if (!fileName) throw new Error(`No migration file ends with ${DATA_MIGRATION_SUFFIX}`);
  return readFileSync(path.join(MIGRATIONS_FOLDER, fileName), 'utf8')
    .split(STATEMENT_BREAKPOINT)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
};

const runDataMigration = async (): Promise<void> => {
  const db = getTestDatabase();
  for (const statement of dataMigrationStatements()) await db.execute(sql.raw(statement));
};

const openWalletWithConfig = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES' });
  const caller = createAuthenticatedCaller(user, session);
  await caller.autoTrading.getConfig({ walletId: wallet.id });
  return { caller, userId: user.id, walletId: wallet.id };
};

const storedWalletConfig = async (walletId: string) => {
  const [stored] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, walletId)).limit(1);
  if (!stored) throw new Error(`Wallet ${walletId} has no config`);
  return stored;
};

const storeWalletLevels = (walletId: string, levels: { trailingActivationPercentShort: string; trailingActivationPercentLong?: string }) =>
  getTestDatabase().update(autoTradingConfig).set(levels).where(eq(autoTradingConfig.walletId, walletId));

const shortLevelOf = async (walletId: string): Promise<number> =>
  parseFloat((await storedWalletConfig(walletId)).trailingActivationPercentShort);

describe('short trailing activation default', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  it('gives a new wallet config the same level for shorts as for longs', async () => {
    const { walletId } = await openWalletWithConfig();

    const stored = await storedWalletConfig(walletId);

    expect(parseFloat(stored.trailingActivationPercentShort)).toBe(NEW_SHORT_LEVEL);
    expect(parseFloat(stored.trailingActivationPercentShort)).toBe(parseFloat(stored.trailingActivationPercentLong));
  });

  describe('rows stored before the default changed', () => {
    it('moves a wallet config still on the old factory level to the new default', async () => {
      const { walletId } = await openWalletWithConfig();
      await storeWalletLevels(walletId, { trailingActivationPercentShort: OLD_FACTORY_SHORT_LEVEL });

      await runDataMigration();

      expect(await shortLevelOf(walletId)).toBe(NEW_SHORT_LEVEL);
    });

    it('leaves a wallet config on a chosen level where it is', async () => {
      const { walletId } = await openWalletWithConfig();
      await storeWalletLevels(walletId, { trailingActivationPercentShort: CHOSEN_SHORT_LEVEL });

      await runDataMigration();

      expect(await shortLevelOf(walletId)).toBe(parseFloat(CHOSEN_SHORT_LEVEL));
    });

    it('changes nothing else on the wallet config it moves', async () => {
      const { walletId } = await openWalletWithConfig();
      await storeWalletLevels(walletId, { trailingActivationPercentShort: OLD_FACTORY_SHORT_LEVEL, trailingActivationPercentLong: CHOSEN_LONG_LEVEL });
      const before = await storedWalletConfig(walletId);

      await runDataMigration();

      const after = await storedWalletConfig(walletId);
      expect(parseFloat(after.trailingActivationPercentShort)).toBe(NEW_SHORT_LEVEL);
      expect(after).toEqual({ ...before, trailingActivationPercentShort: after.trailingActivationPercentShort });
      expect(parseFloat(after.trailingActivationPercentLong)).toBe(parseFloat(CHOSEN_LONG_LEVEL));
    });

    it('moves only the wallet configs on the old factory level when several exist', async () => {
      const onOldFactoryLevel = await openWalletWithConfig();
      const onChosenLevel = await openWalletWithConfig();
      await storeWalletLevels(onOldFactoryLevel.walletId, { trailingActivationPercentShort: OLD_FACTORY_SHORT_LEVEL });
      await storeWalletLevels(onChosenLevel.walletId, { trailingActivationPercentShort: CHOSEN_SHORT_LEVEL });

      await runDataMigration();

      expect(await shortLevelOf(onOldFactoryLevel.walletId)).toBe(NEW_SHORT_LEVEL);
      expect(await shortLevelOf(onChosenLevel.walletId)).toBe(parseFloat(CHOSEN_SHORT_LEVEL));
    });

    it('leaves a per-symbol level of 1.272 where it is', async () => {
      const { caller, walletId } = await openWalletWithConfig();
      await caller.trading.updateSymbolTrailingConfig({
        walletId,
        symbol: SYMBOL,
        useIndividualConfig: true,
        trailingActivationPercentShort: OLD_FACTORY_SHORT_LEVEL,
      });

      await runDataMigration();

      const [symbolRow] = await getTestDatabase().select().from(symbolTrailingStopOverrides).where(eq(symbolTrailingStopOverrides.walletId, walletId));
      expect(parseFloat(symbolRow?.trailingActivationPercentShort ?? '0')).toBe(parseFloat(OLD_FACTORY_SHORT_LEVEL));
    });

    it('leaves a trading profile level of 1.272 where it is', async () => {
      const { userId } = await openWalletWithConfig();
      const profile = await createTestTradingProfile({ userId });
      await getTestDatabase().update(tradingProfiles).set({ trailingActivationPercentShort: OLD_FACTORY_SHORT_LEVEL }).where(eq(tradingProfiles.id, profile.id));

      await runDataMigration();

      const [storedProfile] = await getTestDatabase().select().from(tradingProfiles).where(eq(tradingProfiles.id, profile.id));
      expect(parseFloat(storedProfile?.trailingActivationPercentShort ?? '0')).toBe(parseFloat(OLD_FACTORY_SHORT_LEVEL));
    });
  });
});
