import { TIME_MS } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, signalSuggestions, tradeExecutions, type Wallet } from '../../db/schema';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { SignalProcessor } from '../../services/auto-trading/processing/signal-processor';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { liveStrategyHub } from '../../services/live-strategy';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import { positionMonitorService } from '../../services/position-monitor';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const SUGGESTION = 'suggestion-1';
const WATCHER = 'watcher-1';
const WALLET_BALANCE = 10_000;
const ENTRY_PRICE = 100;
const PRICE_BELOW_THE_STOP = 90;
const CHOSEN_SIZE_PERCENT = 5;

const watchers = new Map<string, ActiveWatcher>();

describe('accepting a suggestion of the semi-assisted mode', () => {
  let caller: ReturnType<typeof createAuthenticatedCaller>;
  let wallet: Wallet;

  const storedSuggestion = async () =>
    (await getTestDatabase().select().from(signalSuggestions).where(eq(signalSuggestions.id, SUGGESTION)))[0];
  const trades = () => getTestDatabase().select().from(tradeExecutions);

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);
  afterEach(() => {
    watchers.clear();
    vi.restoreAllMocks();
  });

  beforeEach(async () => {
    await cleanupTables();
    const { user, session } = await createAuthenticatedUser();
    caller = createAuthenticatedCaller(user, session);
    wallet = await createTestWallet({ userId: user.id, walletType: 'paper', marketType: 'FUTURES', initialBalance: String(WALLET_BALANCE) });
    await getTestDatabase().insert(autoTradingConfig).values({
      id: 'config', userId: user.id, walletId: wallet.id, isEnabled: true, enabledSetupTypes: '[]', tradingMode: 'semi_assisted', positionSizePercent: '10',
    });
    await getTestDatabase().insert(signalSuggestions).values({
      id: SUGGESTION, userId: user.id, walletId: wallet.id, watcherId: WATCHER, symbol: SYMBOL, interval: '1h', side: 'LONG',
      setupType: 'hull-ma-trend', strategyId: 'hull-ma-trend', entryPrice: String(ENTRY_PRICE), stopLoss: '95', takeProfit: '115', riskRewardRatio: '3',
      confidence: 80, positionSizePercent: '10', expiresAt: new Date(Date.now() + TIME_MS.HOUR),
    });
    watchers.set(WATCHER, {
      walletId: wallet.id, userId: user.id, symbol: SYMBOL, interval: '1h', marketType: 'FUTURES', exchange: 'BINANCE',
      enabledStrategies: ['hull-ma-trend'], stopTimer: () => {}, lastProcessedTime: 0, isManual: true,
    });
    vi.spyOn(autoTradingScheduler['watcherManager'], 'getActiveWatchersMap').mockReturnValue(watchers);
    vi.spyOn(liveStrategyHub, 'open').mockResolvedValue([]);
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(ENTRY_PRICE);
    vi.spyOn(getMinNotionalFilterService(), 'validateQuantityAgainstMinQty').mockResolvedValue({ isValid: true, minQty: 0, minValue: 0 });
  });

  it('opens the trade with the size chosen and links it to the suggestion', async () => {
    const accepted = await caller.signalSuggestions.accept({ id: SUGGESTION, positionSizePercent: CHOSEN_SIZE_PERCENT });

    const [trade] = await trades();
    expect(trade).toMatchObject({ symbol: SYMBOL, side: 'LONG', status: 'open', setupType: 'hull-ma-trend', entryInterval: '1h' });
    expect(Number(trade?.quantity) * ENTRY_PRICE).toBeCloseTo((WALLET_BALANCE * CHOSEN_SIZE_PERCENT) / 100, 0);
    expect(accepted).toMatchObject({ status: 'accepted', tradeExecutionId: trade?.id });
  });

  it('does not raise the exposure cap of the wallet with the size chosen', async () => {
    await getTestDatabase().update(autoTradingConfig).set({ positionSizePercent: '1', maxPositionSize: '100', maxGlobalExposurePercent: '100' });

    await expect(caller.signalSuggestions.accept({ id: SUGGESTION, positionSizePercent: 50 })).rejects.toMatchObject({ code: 'CONFLICT' });

    expect(await trades()).toEqual([]);
  });

  it('opens one trade when it is accepted twice at the same time', async () => {
    const answers = await Promise.allSettled([caller.signalSuggestions.accept({ id: SUGGESTION }), caller.signalSuggestions.accept({ id: SUGGESTION })]);

    expect(answers.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await trades()).toHaveLength(1);
  });

  it('says why nothing was opened and stays pending when the price passed the stop', async () => {
    vi.mocked(positionMonitorService.getCurrentPrice).mockResolvedValue(PRICE_BELOW_THE_STOP);

    await expect(caller.signalSuggestions.accept({ id: SUGGESTION })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Invalid SL after slippage' });

    expect(await trades()).toEqual([]);
    expect(await storedSuggestion()).toMatchObject({ status: 'pending', tradeExecutionId: null });
  });

  it('stays pending when its watcher is stopped', async () => {
    watchers.clear();

    await expect(caller.signalSuggestions.accept({ id: SUGGESTION })).rejects.toMatchObject({ code: 'CONFLICT' });

    expect(await storedSuggestion()).toMatchObject({ status: 'pending' });
  });

  it('stays pending when the entry breaks', async () => {
    vi.spyOn(SignalProcessor.prototype, 'openSuggestedTrade').mockRejectedValue(new Error('no candles'));

    await expect(caller.signalSuggestions.accept({ id: SUGGESTION })).rejects.toThrow('no candles');

    expect(await storedSuggestion()).toMatchObject({ status: 'pending' });
  });
});
