import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

const SYMBOL = 'BTCUSDT';
const LIMIT_PRICE = 49_800;
const CONFIGURED_LEVERAGE = 10;
const LEVERAGE_WHEN_NOT_READ = 1;
const client = fakeFuturesAccount.Client.prototype;
const SETUP_CALLS = ['getFuturesSymbolConfig', 'getMarkPrice', 'setMarginType'] as const;

type SetupCall = (typeof SETUP_CALLS)[number];

describe('margin type, leverage and mark price of a live limit order', () => {
  let createLimitOrder: () => Promise<unknown>;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    const caller = createAuthenticatedCaller(user, session);
    createLimitOrder = () => caller.trading.createOrder({
      walletId: wallet.id, symbol: SYMBOL, marketType: 'FUTURES', side: 'BUY', type: 'LIMIT', quantity: '0.01', price: String(LIMIT_PRICE),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const failOn = (call: SetupCall) => vi.spyOn(client, call).mockRejectedValue(new Error(`${call} failed`));

  const storedLeverage = async (): Promise<number | null | undefined> => {
    const [entry] = await getTestDatabase().select().from(tradeExecutions);
    return entry?.leverage;
  };

  it.each(SETUP_CALLS)('are asked together, and the order waits for %s', async (slowest) => {
    const submit = vi.spyOn(client, 'submitNewOrder');
    const started: SetupCall[] = [];
    let answerTheSlowest: () => void = () => undefined;
    const slowestAnswered = new Promise<void>((resolve) => { answerTheSlowest = resolve; });
    for (const call of SETUP_CALLS) {
      const answer = client[call] as (...args: unknown[]) => Promise<never>;
      vi.spyOn(client, call).mockImplementation(async (...args: unknown[]) => {
        started.push(call);
        if (call === slowest) await slowestAnswered;
        return answer(...args);
      });
    }

    const created = createLimitOrder();
    await vi.waitFor(() => expect([...started].sort()).toEqual([...SETUP_CALLS]));
    expect(submit).not.toHaveBeenCalled();
    answerTheSlowest();
    await created;

    expect(submit).toHaveBeenCalledTimes(1);
    expect(await storedLeverage()).toBe(CONFIGURED_LEVERAGE);
  });

  it('refuse the order when the mark price cannot be read', async () => {
    const submit = vi.spyOn(client, 'submitNewOrder');
    failOn('getMarkPrice');

    await expect(createLimitOrder()).rejects.toThrow('getMarkPrice failed');

    expect(submit).not.toHaveBeenCalled();
    expect(await storedLeverage()).toBeUndefined();
  });

  it('do not refuse the order when the margin type cannot be set', async () => {
    failOn('setMarginType');

    await createLimitOrder();

    expect(await storedLeverage()).toBe(CONFIGURED_LEVERAGE);
  });

  it('do not refuse the order when the leverage cannot be read', async () => {
    failOn('getFuturesSymbolConfig');

    await createLimitOrder();

    expect(await storedLeverage()).toBe(LEVERAGE_WHEN_NOT_READ);
  });
});
