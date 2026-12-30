import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { incomeEvents } from '../../db/schema';
import { syncSpotOrders } from '../../services/spot/sync-spot-orders';
import { fakeSpotAccount } from '../helpers/fake-spot-account';
import { createLiveSpotWallet, readTrades, spotFilters, type LiveSpotWallet } from '../helpers/live-spot-wallet';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';

const futuresAccount = vi.hoisted(() => ({ opened: vi.fn() }));

vi.mock('binance', async () => ({
  ...(await (await import('../helpers/fake-spot-account')).binanceSdkWithFakeSpotAccount()),
  USDMClient: class {
    constructor() {
      futuresAccount.opened();
    }
  },
}));
vi.mock('../../services/min-notional-filter', () => ({ getMinNotionalFilterService: () => ({ getSymbolFilters: async () => spotFilters }) }));
vi.mock('../../services/websocket', () => ({ getWebSocketService: () => null }));

const { SYMBOL } = fakeSpotAccount;
const WAITING_BUY = { side: 'BUY', type: 'LIMIT', quantity: '0.1', price: '40000' } as const;

let live: LiveSpotWallet;

const order = (ticket: Partial<Parameters<LiveSpotWallet['caller']['trading']['createOrder']>[0]>) =>
  live.caller.trading.createOrder({ walletId: live.wallet.id, symbol: SYMBOL, side: 'BUY', type: 'MARKET', quantity: '0.1', marketType: 'SPOT', ...ticket });

const balanceNow = async () => {
  const [wallet] = await live.caller.wallet.list();
  return { free: Number(wallet?.currentBalance), total: Number(wallet?.totalWalletBalance) };
};

const resultsNow = async () => {
  const rows = await getTestDatabase().select().from(incomeEvents).where(eq(incomeEvents.walletId, live.wallet.id));
  const sumOf = (type: string) => Number(rows.filter(({ incomeType }) => incomeType === type).reduce((sum, { amount }) => sum + Number(amount), 0).toFixed(6));
  return { profit: sumOf('REALIZED_PNL'), fees: sumOf('COMMISSION') };
};

describe('the balance and the results of a live spot wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeSpotAccount.reset();
    futuresAccount.opened.mockClear();
    live = await createLiveSpotWallet();
  });

  it.each([
    ['the balance button', () => live.caller.wallet.syncBalance({ id: live.wallet.id })],
    ['the full audit', () => live.caller.wallet.runFullAudit({ id: live.wallet.id })],
    ['the portfolio reading', () => live.caller.wallet.getPortfolio({ id: live.wallet.id })],
  ])('keeps the USDT reserved by a waiting purchase out of the free USDT after %s', async (_name, read) => {
    await order(WAITING_BUY);

    await read();

    expect(await balanceNow()).toEqual({ free: 6000, total: 10_000 });
  });

  it('leaves the futures account alone when the results are synced', async () => {
    const { id } = live.wallet;

    await live.caller.wallet.syncTransfers({ id });
    await live.caller.wallet.fullResyncIncome({ id });
    await live.caller.wallet.runFullAudit({ id });

    expect(futuresAccount.opened).not.toHaveBeenCalled();
  });

  it('records each sale once, with its part of the fees', async () => {
    await order({});
    fakeSpotAccount.moveMarketTo(52_000);
    await order({ side: 'SELL', quantity: '0.04' });
    expect(await resultsNow()).toEqual({ profit: 80, fees: -4.08 });

    await order({ side: 'SELL', quantity: '0.06' });
    await syncSpotOrders(live.wallet);

    expect(await resultsNow()).toEqual({ profit: 200, fees: -10.2 });
    const [closed] = await readTrades(live.wallet, 'closed');
    expect(Number(closed?.pnl)).toBeCloseTo(189.8, 6);
  });

  it('ends the equity curve at the result of the closed trade', async () => {
    await order({});
    fakeSpotAccount.moveMarketTo(52_000);
    await order({ side: 'SELL' });

    const curve = await live.caller.analytics.getEquityCurve({ walletId: live.wallet.id });
    const [closed] = await readTrades(live.wallet, 'closed');

    expect(Number(curve.at(-1)?.balance) - Number(curve[0]?.balance)).toBeCloseTo(Number(closed?.pnl), 6);
  });
});
