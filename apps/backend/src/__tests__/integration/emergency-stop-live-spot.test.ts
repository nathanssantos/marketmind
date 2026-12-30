import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import { positionMonitorService } from '../../services/position-monitor';
import { claimAutomaticEntry, forgetAutomaticEntries } from '../../services/trading/automatic-entry-claims';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestAutoTradingConfig, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

type WalletOptions = Partial<Parameters<typeof createTestWallet>[0]>;

const KEYS = { apiKey: 'key', apiSecret: 'secret' };
const STOP_ORDER_ID = '7001';

const stopWithOpenTrade = async (walletOptions: WalletOptions) => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, marketType: 'SPOT', ...walletOptions });
  await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id });
  await getTestDatabase().update(autoTradingConfig).set({ isEnabled: true }).where(eq(autoTradingConfig.walletId, wallet.id));
  const trade = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: 'BTCUSDT', marketType: 'SPOT', stopLossOrderId: STOP_ORDER_ID });

  const result = await createAuthenticatedCaller(user, session).autoTrading.emergencyStop({ walletId: wallet.id });

  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, trade.id));
  const [config] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, wallet.id));
  return { result, row, config };
};

describe('emergency stop of a spot wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    forgetAutomaticEntries();
  });

  it.each<[string, WalletOptions]>([
    ['live', { walletType: 'live', ...KEYS }],
    ['testnet', { walletType: 'testnet', ...KEYS }],
    ['Interactive Brokers', { walletType: 'live', exchange: 'INTERACTIVE_BROKERS', ...KEYS }],
  ])('%s: keeps the trade open with its stop, because nothing was sold', async (_kind, walletOptions) => {
    const { result, row, config } = await stopWithOpenTrade(walletOptions);

    expect(row).toMatchObject({ status: 'open', stopLossOrderId: STOP_ORDER_ID, exitPrice: null, exitReason: null, closedAt: null });
    expect(result).toMatchObject({ success: false, errors: ['Spot positions must be closed by hand on the exchange'], problems: [{ code: 'spotPositionsNotClosed', params: {} }] });
    expect(config?.isEnabled).toBe(false);
  });

  it('live: has nothing to ask for when no trade is open', async () => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'SPOT', ...KEYS });

    await expect(createAuthenticatedCaller(user, session).autoTrading.emergencyStop({ walletId: wallet.id })).resolves.toMatchObject({ success: true, errors: [] });
  });

  it('live: waits for an entry in progress and asks for a close of the trade it opened', async () => {
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'SPOT', ...KEYS });
    await createTestAutoTradingConfig({ userId: user.id, walletId: wallet.id });
    await getTestDatabase().update(autoTradingConfig).set({ isEnabled: true }).where(eq(autoTradingConfig.walletId, wallet.id));
    const finishEntry = claimAutomaticEntry({ walletId: wallet.id, symbol: 'BTCUSDT' });

    const stop = createAuthenticatedCaller(user, session).autoTrading.emergencyStop({ walletId: wallet.id });
    await vi.waitFor(async () => {
      const [config] = await getTestDatabase().select().from(autoTradingConfig).where(eq(autoTradingConfig.walletId, wallet.id));
      expect(config?.isEnabled).toBe(false);
    });
    await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: 'BTCUSDT', marketType: 'SPOT', stopLossOrderId: STOP_ORDER_ID });
    finishEntry?.();

    await expect(stop).resolves.toMatchObject({ success: false, problems: [{ code: 'spotPositionsNotClosed', params: {} }] });
  });

  it('paper: closes the trade', async () => {
    const readPrice = vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(51_000);
    const { result, row } = await stopWithOpenTrade({ walletType: 'paper' });
    readPrice.mockRestore();

    expect(row).toMatchObject({ status: 'closed', exitReason: 'EMERGENCY_STOP', exitPrice: '51000.00000000' });
    expect(result).toMatchObject({ success: true, errors: [] });
  });
});
