import type { TradingSetup } from '@marketmind/types';
import { WatcherLogBuffer } from '@marketmind/logger';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, tradeExecutions, type AutoTradingConfig } from '../../db/schema';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { validateExecutionChecks } from '../../services/auto-trading/validation/execution-validator';
import type { FilterValidator } from '../../services/auto-trading/validation/filter-validator';
import { getMinNotionalFilterService } from '../../services/min-notional-filter';
import { positionMonitorService } from '../../services/position-monitor';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createTestUser, createTestWallet } from '../helpers/test-fixtures';

const WALLET_BALANCE = 1000;
const ENTRY_PRICE = 100;

const allFiltersPass = { validateFilters: async () => ({ passed: true }) } as unknown as FilterValidator;

describe('the limits of an automatic entry', () => {
  let userId: string;
  let walletId: string;

  const configure = async (overrides: Partial<typeof autoTradingConfig.$inferInsert> = {}): Promise<AutoTradingConfig> => {
    const [config] = await getTestDatabase()
      .insert(autoTradingConfig)
      .values({ id: 'config', userId, walletId, isEnabled: true, enabledSetupTypes: '[]', positionSizePercent: '10', ...overrides })
      .returning();
    return config!;
  };

  const openTrade = (overrides: Partial<typeof tradeExecutions.$inferInsert> = {}) =>
    getTestDatabase().insert(tradeExecutions).values({
      id: `trade-${overrides.symbol ?? 'BTCUSDT'}`, userId, walletId, symbol: 'BTCUSDT', side: 'LONG', status: 'open', setupType: 'test',
      marketType: 'FUTURES', entryPrice: String(ENTRY_PRICE), quantity: '1', openedAt: new Date(), ...overrides,
    });

  const checkEntry = async ({ config, watchers = 1, setup = {} }: { config: AutoTradingConfig; watchers?: number; setup?: Partial<TradingSetup> }) => {
    const watcher = { walletId, userId, symbol: 'BTCUSDT', interval: '1h', marketType: 'FUTURES' } as ActiveWatcher;
    const signal = { type: 'test', direction: 'LONG', entryPrice: ENTRY_PRICE, stopLoss: 98, takeProfit: 110, ...setup } as TradingSetup;
    const logBuffer = new WatcherLogBuffer('watcher', 'BTCUSDT', '1h', 'FUTURES');
    const rejections = vi.spyOn(logBuffer, 'addRejection');
    const accepted = await validateExecutionChecks(
      watcher, signal, config, [], [], allFiltersPass, () => ({ active: true, watchers }), WALLET_BALANCE, logBuffer,
    );
    accepted?.release();
    return { accepted, reason: rejections.mock.calls[0]?.[0].details?.['reason'] };
  };

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(ENTRY_PRICE);
    vi.spyOn(getMinNotionalFilterService(), 'validateQuantityAgainstMinQty').mockResolvedValue({ isValid: true, minQty: 0, minValue: 0 });
    const { user } = await createTestUser();
    userId = user.id;
    walletId = (await createTestWallet({ userId, initialBalance: String(WALLET_BALANCE) })).id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('concurrent positions', () => {
    it('stops at the configured maximum when more watchers are running', async () => {
      const config = await configure({ maxConcurrentPositions: 2 });
      await openTrade({ symbol: 'ETHUSDT' });
      await openTrade({ symbol: 'SOLUSDT' });

      expect(await checkEntry({ config, watchers: 10 })).toMatchObject({ accepted: null, reason: 'Maximum concurrent positions reached (2)' });
    });

    it('reaches the configured maximum with a single watcher', async () => {
      const config = await configure({ maxConcurrentPositions: 3 });
      await openTrade({ symbol: 'ETHUSDT' });
      await openTrade({ symbol: 'SOLUSDT' });

      expect((await checkEntry({ config, watchers: 1 })).accepted?.dynamicSize.quantity).toBe(1);
    });

    it('caps the total exposure by the configured maximum, not by the watchers', async () => {
      const config = await configure({ maxConcurrentPositions: 2 });
      await openTrade({ symbol: 'ETHUSDT', quantity: '1.5' });

      expect(await checkEntry({ config, watchers: 10 })).toMatchObject({ accepted: null, reason: 'Total exposure would exceed maximum (200.00 USDT)' });
    });
  });
});
