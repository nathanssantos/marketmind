import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { positions, tradeExecutions } from '../../db/schema';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const fakeExchange = vi.hoisted(() => {
  const requests: string[] = [];
  const client = new Proxy(
    {},
    {
      get: (_target, method) => {
        if (method === 'then') return undefined;
        return async (params: { side?: string; type?: string; quantity?: string; triggerPrice?: string }) => {
          requests.push(String(method));
          return {
            ...params,
            orderId: '9001',
            algoId: '9002',
            status: 'FILLED',
            avgPrice: '50500',
            price: '0',
            executedQty: params?.quantity ?? '0',
            positionAmt: '0.01',
            entryPrice: '50000',
          };
        };
      },
    },
  );
  return { requests, client };
});

vi.mock('../../exchange', async () => ({
  ...(await vi.importActual<typeof import('../../exchange')>('../../exchange')),
  getFuturesClient: () => fakeExchange.client,
  getSpotClient: () => fakeExchange.client,
}));

vi.mock('../../services/binance/binance-futures-client', async () => ({
  ...(await vi.importActual<typeof import('../../services/binance/binance-futures-client')>(
    '../../services/binance/binance-futures-client',
  )),
  createBinanceFuturesClient: () => fakeExchange.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async () => ({
  ...(await vi.importActual<typeof import('../../services/auto-trading/min-notional-filter')>('../../services/auto-trading/min-notional-filter')),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () =>
      new Map([['BTCUSDT', { minNotional: 100, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
  }),
}));

const setupPaperAndLiveWallets = async () => {
  const { user, session } = await createAuthenticatedUser();
  const paperWallet = await createTestWallet({ userId: user.id, walletType: 'paper' });
  const liveWallet = await createTestWallet({
    userId: user.id,
    walletType: 'live',
    apiKey: 'encrypted-api-key',
    apiSecret: 'encrypted-api-secret',
  });
  return { user, paperWallet, liveWallet, caller: createAuthenticatedCaller(user, session) };
};

const openPositionRow = (caller: ReturnType<typeof createAuthenticatedCaller>, walletId: string) =>
  caller.trading.createPosition({
    walletId,
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryPrice: '50000',
    entryQty: '0.01',
  });

const readPosition = async (id: string) =>
  (await getTestDatabase().select().from(positions).where(eq(positions.id, id)))[0];

const readExecution = async (id: string) =>
  (await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)))[0];

describe('a call that names a wallet acts only on rows of that wallet', () => {
  beforeAll(setupTestDatabase);

  afterAll(async () => {
    await cleanupTables();
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeExchange.requests.length = 0;
  });

  it('refuses to close a position of a live wallet when the call names a paper wallet', async () => {
    const { paperWallet, liveWallet, caller } = await setupPaperAndLiveWallets();
    const livePosition = await openPositionRow(caller, liveWallet.id);
    const ofUnknownRow = await caller.trading
      .closePosition({ id: 'no-such-position', walletId: paperWallet.id })
      .catch((error: unknown) => error);

    await expect(
      caller.trading.closePosition({ id: livePosition.id, walletId: paperWallet.id, exitPrice: '50500' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: (ofUnknownRow as Error).message });

    expect(fakeExchange.requests).toEqual([]);
    expect((await readPosition(livePosition.id))?.status).toBe('open');
  });

  it('refuses to move the stop and target of a live wallet when the call names a paper wallet', async () => {
    const { user, paperWallet, liveWallet, caller } = await setupPaperAndLiveWallets();
    const liveExecution = await createTestTradeExecution({
      userId: user.id,
      walletId: liveWallet.id,
      quantity: '0.01',
      entryPrice: '50000',
      stopLoss: '48000',
      stopLossAlgoId: '7001',
    });
    const before = await readExecution(liveExecution.id);
    const ofUnknownRow = await caller.trading
      .updateTradeExecutionSLTP({ id: 'no-such-execution', walletId: paperWallet.id, stopLoss: 49000 })
      .catch((error: unknown) => error);

    await expect(
      caller.trading.updateTradeExecutionSLTP({
        id: liveExecution.id,
        walletId: paperWallet.id,
        stopLoss: 49000,
        takeProfit: 55000,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: (ofUnknownRow as Error).message });

    expect(fakeExchange.requests).toEqual([]);
    expect(await readExecution(liveExecution.id)).toEqual(before);
  });

  it('closes a position and moves a stop when the call names their own wallet', async () => {
    const { user, paperWallet, caller } = await setupPaperAndLiveWallets();
    const position = await openPositionRow(caller, paperWallet.id);
    const execution = await createTestTradeExecution({
      userId: user.id,
      walletId: paperWallet.id,
      quantity: '0.01',
      entryPrice: '50000',
    });

    await caller.trading.closePosition({ id: position.id, walletId: paperWallet.id, exitPrice: '50500' });
    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, walletId: paperWallet.id, stopLoss: 49000 });

    expect((await readPosition(position.id))?.status).toBe('closed');
    expect(parseFloat((await readExecution(execution.id))?.stopLoss ?? '0')).toBe(49000);
  });
});
