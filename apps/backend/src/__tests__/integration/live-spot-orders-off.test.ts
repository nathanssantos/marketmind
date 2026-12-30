import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { positions, tradeExecutions } from '../../db/schema';
import { autoTradingService } from '../../services/auto-trading';
import { encryptApiKey } from '../../services/encryption';
import { LIVE_SCALPING_OFF, LIVE_SPOT_ORDERS_OFF } from '../../utils/trading-validation';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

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
const FUTURES_REFUSED = 'Spot wallets cannot trade futures';

const setup = async (walletType: 'live' | 'testnet' = 'live') => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType, marketType: 'SPOT', apiKey: encryptApiKey('key'), apiSecret: encryptApiKey('secret') });
  return { user, wallet, caller: createAuthenticatedCaller(user, session), target: { walletId: wallet.id, symbol: SYMBOL } };
};

const setupTrade = async (status: 'open' | 'pending') => {
  const context = await setup();
  const trade = await createTestTradeExecution({
    userId: context.user.id,
    walletId: context.wallet.id,
    symbol: SYMBOL,
    marketType: 'SPOT',
    status,
    ...(status === 'open' ? { stopLoss: '48000', stopLossOrderId: '7001' } : {}),
  });
  const readTrade = async () => (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, trade.id)))[0];
  return { ...context, trade, readTrade };
};

describe('orders on a live spot wallet are turned off', () => {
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

  it.each([
    ['a market buy', { side: 'BUY', type: 'MARKET' }],
    ['a limit sell', { side: 'SELL', type: 'LIMIT', price: '60000' }],
  ] as const)('refuses %s', async (_name, order) => {
    const { caller, target } = await setup();

    await expect(caller.trading.createOrder({ ...target, marketType: 'SPOT', quantity: '0.01', ...order })).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);
    expect(exchangeCalls).toEqual([]);
  });

  it('refuses a close and a stop move before it cancels the stop in place', async () => {
    const { caller, trade, readTrade } = await setupTrade('open');

    await expect(caller.trading.closeTradeExecution({ id: trade.id, exitPrice: '50000' })).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);
    await expect(caller.trading.updateTradeExecutionSLTP({ id: trade.id, stopLoss: 49_000 })).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);

    expect(exchangeCalls).toEqual([]);
    expect(await readTrade()).toMatchObject({ status: 'open', stopLoss: trade.stopLoss, stopLossOrderId: '7001' });
  });

  it('refuses to put a stop on a trade that has none', async () => {
    const { user, wallet, caller } = await setup();
    const trade = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, marketType: 'SPOT' });

    await expect(caller.autoTrading.recoverUnprotectedPosition({ executionId: trade.id, stopLoss: 48_000 })).rejects.toThrow(LIVE_SPOT_ORDERS_OFF);
    expect(exchangeCalls).toEqual([]);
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

  it.each(['live', 'testnet'] as const)('%s: never reaches the futures account of the same key', async (walletType) => {
    const { user, wallet, caller, target } = await setup(walletType);
    await getTestDatabase().insert(positions).values({ id: 'futures-position', userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: '50000', entryQty: '0.01', status: 'open' });
    const closeRefused = walletType === 'live' ? LIVE_SPOT_ORDERS_OFF : FUTURES_REFUSED;

    await expect(caller.futuresTrading.closePosition(target)).rejects.toThrow(closeRefused);
    await expect(caller.futuresTrading.closePositionAndCancelOrders(target)).rejects.toThrow(closeRefused);
    await expect(caller.trading.closePosition({ id: 'futures-position', exitPrice: '50000' })).rejects.toThrow(closeRefused);
    await expect(caller.futuresTrading.cancelOrder({ ...target, orderId: '1', isAlgo: true })).rejects.toThrow(FUTURES_REFUSED);
    await expect(caller.futuresTrading.cancelAllAlgoOrders(target)).rejects.toThrow(FUTURES_REFUSED);
    await expect(caller.futuresTrading.cancelAllOrders(target)).rejects.toThrow(FUTURES_REFUSED);
    await expect(caller.futuresTrading.setLeverage({ ...target, leverage: 5 })).rejects.toThrow(FUTURES_REFUSED);
    await expect(caller.futuresTrading.setMarginType({ ...target, marginType: 'CROSSED' })).rejects.toThrow(FUTURES_REFUSED);
    await expect(caller.trading.setFuturesLeverage({ ...target, leverage: 5 })).rejects.toThrow(FUTURES_REFUSED);
    await expect(caller.trading.setFuturesMarginType({ ...target, marginType: 'CROSSED' })).rejects.toThrow(FUTURES_REFUSED);
    await expect(caller.trading.setFuturesPositionMode({ walletId: wallet.id, dualSidePosition: true })).rejects.toThrow(FUTURES_REFUSED);
    await expect(caller.scalping.start({ walletId: wallet.id })).rejects.toThrow(walletType === 'live' ? LIVE_SCALPING_OFF : FUTURES_REFUSED);
    expect(exchangeCalls).toEqual([]);
  });

  it('stores a position of a spot wallet as spot', async () => {
    const { caller, target } = await setup();

    const { id } = await caller.trading.createPosition({ ...target, side: 'LONG', entryPrice: '50000', entryQty: '0.01' });

    const [row] = await getTestDatabase().select().from(positions).where(eq(positions.id, id));
    expect(row?.marketType).toBe('SPOT');
  });

  it('still cancels an entry that waits', async () => {
    const { user, wallet, caller, trade, readTrade } = await setupTrade('pending');
    await createTestOrder({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, orderId: '7002' });
    await getTestDatabase().update(tradeExecutions).set({ entryOrderId: '7002' }).where(eq(tradeExecutions.id, trade.id));

    await caller.trading.closeTradeExecution({ id: trade.id });

    expect(exchangeCalls).toEqual(['cancelOrder']);
    expect((await readTrade())?.status).toBe('cancelled');
  });
});
