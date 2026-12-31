import type { TradingSetup } from '@marketmind/types';
import { WatcherLogBuffer } from '@marketmind/logger';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, incomeEvents, tradeExecutions, wallets, type AutoTradingConfig, type TradingProfileRow } from '../../db/schema';
import type { IncomeType } from '../../constants/income-types';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { validateExecutionChecks } from '../../services/auto-trading/validation/execution-validator';
import type { FilterValidator } from '../../services/auto-trading/validation/filter-validator';
import * as walletDrawdown from '../../services/income-events/walletDrawdown';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import { positionMonitorService } from '../../services/position-monitor';
import { applyProfileOverrides } from '../../services/auto-trading/profile-applicator';
import { pyramidingService } from '../../services/pyramiding/pyramiding';
import { riskManagerService } from '../../services/executions/risk-manager';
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
    const accepted = await validateExecutionChecks({
      watcher,
      setup: signal,
      config,
      cycleKlines: [],
      filterValidator: allFiltersPass,
      getWatcherStatus: () => ({ active: true, watchers }),
      walletBalance: WALLET_BALANCE,
      logBuffer,
    });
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

  describe('the settings of a trading profile', () => {
    it('size the entry instead of the wallet settings', async () => {
      const config = applyProfileOverrides(await configure({ positionSizePercent: '10' }), { positionSizePercent: '2.00' } as TradingProfileRow);

      expect((await checkEntry({ config })).accepted?.dynamicSize.quantity).toBe(0.2);
    });

    it('decide the exposure an add may still take', async () => {
      const wallet = await configure({ positionSizePercent: '50', maxConcurrentPositions: 2, pyramidScaleFactor: '1.00' });
      const config = applyProfileOverrides(wallet, { positionSizePercent: '10.00', maxConcurrentPositions: 1 } as TradingProfileRow);
      await openTrade({ quantity: '0.5', entryPrice: '90' });

      const size = await pyramidingService.calculateDynamicPositionSize({
        userId, walletId, symbol: 'BTCUSDT', direction: 'LONG', config, walletBalance: 800, entryPrice: ENTRY_PRICE,
      });

      expect(size.quantity).toBe(0.35);
    });

    it('decide whether an add is evaluated', async () => {
      const wallet = await configure({ pyramidingEnabled: true });
      await openTrade({ entryPrice: '90' });

      const evaluation = await pyramidingService.evaluatePyramidByMode({
        userId, walletId, symbol: 'BTCUSDT', direction: 'LONG', config: { ...wallet, pyramidingEnabled: false },
        currentPrice: ENTRY_PRICE, klines: [], stopLoss: null,
      });

      expect(evaluation).toMatchObject({ canPyramid: false, reason: 'Pyramiding is disabled' });
    });
  });

  describe('after a trade of the strategy closed', () => {
    const HOUR_MS = 60 * 60 * 1000;
    const closeTradeTwoCandlesAgo = () => openTrade({ status: 'closed', entryInterval: '1h', closedAt: new Date(Date.now() - 2.1 * HOUR_MS) });

    it.each([
      [15, true],
      [180, false],
    ])('a profile cooldown of %s minutes decides whether the next entry is accepted: %s', async (cooldownMinutes, isAccepted) => {
      const config = applyProfileOverrides(await configure(), { useCooldown: true, cooldownMinutes } as TradingProfileRow);
      await closeTradeTwoCandlesAgo();

      expect((await checkEntry({ config })).accepted !== null).toBe(isAccepted);
    });
  });

  describe('an add to an open position', () => {
    const ADD_PRICE = 106;
    const addSetup = { entryPrice: ADD_PRICE, stopLoss: 105, takeProfit: 130 };

    beforeEach(() => {
      vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(ADD_PRICE);
    });

    it('does not count as another position', async () => {
      const config = await configure({ pyramidingEnabled: true, maxPositionSize: '50', positionSizePercent: '30', maxConcurrentPositions: 1 });
      await openTrade({ stopLoss: '98' });

      expect((await checkEntry({ config, setup: addSetup })).accepted?.dynamicSize.quantity).toBe(0.8);
    });

    it('is refused when the merged position passes the maximum size', async () => {
      const config = await configure({ pyramidingEnabled: true, maxPositionSize: '18' });
      await openTrade({ stopLoss: '98' });

      expect(await checkEntry({ config, setup: addSetup })).toMatchObject({ accepted: null, reason: 'Position size exceeds maximum allowed (180.00 USDT)' });
    });

    it('fits when the merged position stays under the maximum size', async () => {
      const config = await configure({ pyramidingEnabled: true, maxPositionSize: '19' });
      await openTrade({ stopLoss: '98' });

      expect((await checkEntry({ config, setup: addSetup })).accepted?.dynamicSize.quantity).toBe(0.8);
    });

    it.each([
      ['95', 'Stop risk (1.38%) exceeds max allowed (1%)'],
      ['99', undefined],
      [null, 'The position to add to has no stop loss'],
    ])('measures the merged risk to the stop that stays at %s', async (stopLoss, reason) => {
      const config = await configure({ pyramidingEnabled: true, maxPositionSize: '50', maxRiskPerStopEnabled: true, maxRiskPerStopPercent: '1' });
      await openTrade({ stopLoss });

      const entry = await checkEntry({ config, setup: addSetup });

      expect(entry.reason).toBe(reason);
      expect(entry.accepted === null).toBe(reason !== undefined);
    });
  });

  it('refuses a new entry that risks more than the maximum to its stop', async () => {
    const config = await configure({ positionSizePercent: '15', maxRiskPerStopEnabled: true, maxRiskPerStopPercent: '1' });

    expect(await checkEntry({ config, setup: { stopLoss: 90, takeProfit: 130 } })).toMatchObject({ accepted: null, reason: 'Stop risk (1.50%) exceeds max allowed (1%)' });
  });

  it('refuses an add when the position closed in the meantime', async () => {
    const config = await configure();

    const validation = await riskManagerService.validateNewPosition({
      walletId, config, entry: { side: 'LONG', entryPrice: ENTRY_PRICE, quantity: 0.1, addsToExecutionId: 'closed' },
    });

    expect(validation).toEqual({ isValid: false, reason: 'The position to add to is no longer open' });
  });

  describe('the maximum drawdown', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

    const receive = async (events: [IncomeType, number][]) => {
      await getTestDatabase().insert(incomeEvents).values(events.map(([incomeType, amount], index) => ({
        walletId, userId, incomeType, amount: String(amount), asset: 'USDT', binanceTranId: index + 1, incomeTime: daysAgo(events.length - index),
      })));
      const currentBalance = events.reduce((balance, [, amount]) => balance + amount, WALLET_BALANCE);
      await getTestDatabase().update(wallets).set({ currentBalance: String(currentBalance) }).where(eq(wallets.id, walletId));
    };

    beforeEach(() => getTestDatabase().update(wallets).set({ createdAt: daysAgo(30) }).where(eq(wallets.id, walletId)));

    it.each<[string, [IncomeType, number][], string | undefined]>([
      ['a wallet that grew to 3000 and fell to 1400', [['REALIZED_PNL', 2000], ['REALIZED_PNL', -1600]], 'Maximum drawdown limit exceeded (53.33% > 15%)'],
      ['a wallet that lost 16%', [['REALIZED_PNL', -160]], 'Maximum drawdown limit exceeded (16.00% > 15%)'],
      ['a loss a deposit covers', [['REALIZED_PNL', -400], ['TRANSFER', 1000]], 'Maximum drawdown limit exceeded (20.00% > 15%)'],
      ['a withdrawal', [['TRANSFER', -200], ['REALIZED_PNL', 1]], undefined],
      ['a drop already recovered', [['REALIZED_PNL', -400], ['REALIZED_PNL', 450]], undefined],
    ])('measures %s from the peak without the transfers', async (_label, events, reason) => {
      const config = await configure({ maxDrawdownEnabled: true, maxDrawdownPercent: '15' });
      await receive(events);

      const entry = await checkEntry({ config });

      expect(entry.reason).toBe(reason);
      expect(entry.accepted === null).toBe(reason !== undefined);
    });

    it('reads the closed trades of a wallet without income events', async () => {
      const config = await configure({ maxDrawdownEnabled: true, maxDrawdownPercent: '15' });
      await openTrade({ symbol: 'ETHUSDT', status: 'closed', exitPrice: '80', pnl: '-200', closedAt: daysAgo(2) });

      expect((await checkEntry({ config })).reason).toBe('Maximum drawdown limit exceeded (20.00% > 15%)');
    });

    it('refuses the entry when it cannot be read', async () => {
      const config = await configure({ maxDrawdownEnabled: true });
      vi.spyOn(walletDrawdown, 'getWalletDrawdownPercent').mockRejectedValue(new Error('database down'));

      expect(await checkEntry({ config })).toMatchObject({ accepted: null, reason: 'Error validating position' });
    });
  });

  describe('the daily loss limit', () => {
    const NOW = new Date('2026-05-06T01:00:00Z');
    const EARLIER_TODAY = new Date('2026-05-06T00:30:00Z');
    const YESTERDAY = new Date('2026-05-05T23:30:00Z');
    const REASON = 'Daily loss limit reached (-50.00 USDT)';

    beforeEach(() => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const closed = (pnl: number, overrides: Partial<typeof tradeExecutions.$inferInsert> = {}) =>
      openTrade({ id: 'closed', symbol: 'ETHUSDT', status: 'closed', pnl: String(pnl), openedAt: EARLIER_TODAY, closedAt: EARLIER_TODAY, ...overrides });
    const stillOpen = (overrides: Partial<typeof tradeExecutions.$inferInsert>) =>
      openTrade({ id: 'open', symbol: 'SOLUSDT', quantity: '0.5', openedAt: EARLIER_TODAY, ...overrides });

    const validate = async () => {
      const config = await configure({ dailyLossLimit: '5' });
      return riskManagerService.validateNewPosition({
        walletId, config, entry: { side: 'LONG', entryPrice: ENTRY_PRICE, quantity: 1, stopLoss: 98 },
      });
    };

    it.each([
      [-48, true],
      [-49, false],
    ])('adds the risk of the new trade to a closed result of %s', async (pnl, isValid) => {
      await closed(pnl);

      expect((await validate()).isValid).toBe(isValid);
    });

    it('counts the partial closes of an open trade', async () => {
      await closed(-20);
      await stillOpen({ partialClosePnl: '-30' });

      expect((await validate()).reason).toBe(REASON);
    });

    it('counts what an open automatic trade is losing now', async () => {
      await closed(-20);
      await stillOpen({ entryPrice: '160' });

      expect((await validate()).reason).toBe(REASON);
    });

    it.each([
      ['a manual trade that is losing', { setupType: null, entryPrice: '160' }],
      ['an automatic trade that is winning', { entryPrice: '40' }],
    ])('leaves out %s', async (_label, trade) => {
      await closed(-48);
      await stillOpen(trade);

      expect((await validate()).isValid).toBe(true);
    });

    it('counts an entry closed because its stop was refused', async () => {
      await closed(-49, { status: 'cancelled', exitReason: 'SL_CREATION_FAILED' });

      expect((await validate()).reason).toBe(REASON);
    });

    it('starts at midnight UTC', async () => {
      await closed(-500, { openedAt: YESTERDAY, closedAt: YESTERDAY });

      expect((await validate()).isValid).toBe(true);
    });

    it('leaves out the partial close of an earlier day', async () => {
      await closed(40, { partialClosePnl: '100', openedAt: YESTERDAY });
      await getTestDatabase().insert(incomeEvents).values({
        walletId, userId, incomeType: 'REALIZED_PNL', amount: '100', asset: 'USDT', binanceTranId: 1, executionId: 'closed', incomeTime: YESTERDAY,
      });

      expect((await validate()).reason).toBe(REASON);
    });

    it('refuses the entry when a price cannot be read', async () => {
      await stillOpen({});
      vi.spyOn(positionMonitorService, 'getCurrentPrice').mockRejectedValue(new Error('no price'));

      expect(await validate()).toEqual({ isValid: false, reason: 'Error validating position' });
    });
  });
});
