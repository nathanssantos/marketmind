import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { positions } from '../../db/schema';
import { autoTradingService } from '../../services/auto-trading/auto-trading';
import { encryptApiKey } from '../../services/account/encryption';
import { LIVE_SPOT_ORDERS_OFF } from '../../utils/trading-validation';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const exchangeCalls = vi.hoisted((): string[] => []);

vi.mock('binance', async () => {
  const actual = await vi.importActual<typeof import('binance')>('binance');
  const WRITES = ['submitNewOrder', 'submitNewAlgoOrder', 'cancelOrder', 'cancelAlgoOrder', 'cancelAllOpenOrders', 'cancelAllAlgoOpenOrders', 'setLeverage', 'setMarginType', 'setPositionMode'];
  class RecordingClient {
    [method: string]: unknown;
    constructor() {
      for (const method of WRITES) {
        this[method] = async () => {
          exchangeCalls.push(method);
          return { orderId: 1, symbol: 'BTCUSDT', status: 'CANCELED' };
        };
      }
    }
    setTimeOffset() {}
    getTimeOffset() { return 0; }
  }
  return { ...actual, USDMClient: RecordingClient, MainClient: RecordingClient };
});

const SYMBOL = 'BTCUSDT';

const setup = async () => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'SPOT', apiKey: encryptApiKey('key'), apiSecret: encryptApiKey('secret') });
  return { user, wallet, caller: createAuthenticatedCaller(user, session), target: { walletId: wallet.id, symbol: SYMBOL } };
};

describe('what stays turned off on live spot wallets', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchangeCalls.length = 0;
  });

  it('refuses to close a stored position', async () => {
    const { user, wallet, caller } = await setup();
    await getTestDatabase().insert(positions).values({ id: 'spot-position', userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: '50000', entryQty: '0.01', status: 'open', marketType: 'SPOT' });

    await expect(caller.trading.closePosition({ id: 'spot-position', exitPrice: '50000' })).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);
    expect(exchangeCalls).toEqual([]);
  });

  it('refuses automatic trading: setups, watchers and the entries of a watcher already running', async () => {
    const { wallet, caller, target } = await setup();

    await expect(caller.autoTrading.executeSetup({ setupId: 'any', walletId: wallet.id, marketType: 'SPOT' })).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);
    await expect(caller.autoTrading.startWatcher({ ...target, interval: '1h', marketType: 'SPOT' })).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);
    await expect(caller.autoTrading.startWatchersBulk({ walletId: wallet.id, symbols: [SYMBOL], interval: '1h', marketType: 'SPOT' })).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);
    await expect(autoTradingService.executeBinanceOrder(wallet, { symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: 0.01 }, 'SPOT')).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);
    expect(exchangeCalls).toEqual([]);
  });

  it('stores a position of a spot wallet as spot', async () => {
    const { caller, target } = await setup();

    const { id } = await caller.trading.createPosition({ ...target, side: 'LONG', entryPrice: '50000', entryQty: '0.01' });

    const [row] = await getTestDatabase().select().from(positions).where(eq(positions.id, id));
    expect(row?.marketType).toBe('SPOT');
  });
});
