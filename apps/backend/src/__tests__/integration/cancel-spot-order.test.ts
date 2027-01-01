import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpotExecutionReport } from '../../services/user-stream';
import { fakeSpotAccount } from '../helpers/fake-spot-account';
import { createLiveSpotWallet, placeAndStore, readOrder, readTrades, storeWaitingEntry, type LiveSpotWallet } from '../helpers/live-spot-wallet';
import { cleanupTables, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';

vi.mock('binance', async () => (await import('../helpers/fake-spot-account')).binanceSdkWithFakeSpotAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({ getSymbolFilters: async () => (await import('../helpers/live-spot-wallet')).spotFilters }),
}));

import { binanceUserStreamService } from '../../services/binance/binance-user-stream';

const { SYMBOL } = fakeSpotAccount;
const QUANTITY = 0.01;
const PRICE = 49_800;
const EXCHANGE_FAILURE = { code: -1000, message: 'An unknown error occurred while processing the request.' };
const NOT_CONFIRMED = { status: 'NOT_CONFIRMED', reason: 'Not every cancel was confirmed. Orders that may still be open on Binance: 1.' };

interface SpotStream {
  handleOrderUpdate: (walletId: string, event: SpotExecutionReport) => Promise<void>;
}

describe('cancelling an order of a live spot wallet answers', () => {
  let owner: LiveSpotWallet;
  let orderId: string;

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    fakeSpotAccount.reset();
    owner = await createLiveSpotWallet();
    orderId = await placeAndStore(owner.wallet, { side: 'BUY', type: 'LIMIT', quantity: QUANTITY, price: PRICE });
    await storeWaitingEntry(owner.wallet, { orderId, quantity: QUANTITY, price: PRICE });
  });

  const cancel = async () => {
    const { status, reason } = await owner.caller.trading.cancelOrder({ walletId: owner.wallet.id, symbol: SYMBOL, orderId, marketType: 'SPOT' });
    return reason === undefined ? { status } : { status, reason };
  };

  const streamReports = (): Promise<void> =>
    (binanceUserStreamService as unknown as SpotStream).handleOrderUpdate(owner.wallet.id, fakeSpotAccount.reportOf(orderId));

  const rows = async () => ({
    order: (await readOrder(orderId))?.status,
    trades: (await readTrades(owner.wallet)).sort((one, other) => String(other.status).localeCompare(String(one.status))).map(({ status, quantity, entryPrice }) => [status, parseFloat(quantity), parseFloat(entryPrice)]),
  });

  const fillAPart = (): void => {
    fakeSpotAccount.fill(orderId, 0.004, PRICE);
    fakeSpotAccount.fill(orderId, 0.001, 49_700);
  };
  const THE_PART = [['open', 0.005, 49_780]];

  it('cancelled, when the order still waited', async () => {
    expect(await cancel()).toEqual({ status: 'CANCELED' });

    expect(await rows()).toEqual({ order: 'CANCELED', trades: [['cancelled', QUANTITY, PRICE]] });
    expect(fakeSpotAccount.workingOrders()).toEqual([]);
  });

  it('executed, when the order filled before the cancel, and opens the trade', async () => {
    fakeSpotAccount.fill(orderId, QUANTITY, PRICE);

    expect(await cancel()).toEqual({ status: 'EXECUTED' });

    expect(await rows()).toEqual({ order: 'FILLED', trades: [['open', QUANTITY, PRICE]] });
  });

  it('cancelled, when the order was cancelled elsewhere before', async () => {
    fakeSpotAccount.end(orderId, 'CANCELED');

    expect(await cancel()).toEqual({ status: 'CANCELED' });

    expect(await rows()).toEqual({ order: 'CANCELED', trades: [['cancelled', QUANTITY, PRICE]] });
  });

  it('cancelled, when a part had filled and this cancel ended the rest, and opens the part', async () => {
    fillAPart();

    expect(await cancel()).toEqual({ status: 'CANCELED' });

    expect(await rows()).toEqual({ order: 'CANCELED', trades: THE_PART });
  });

  it('executed, when the order had ended in part before the cancel, and opens the part once', async () => {
    fillAPart();
    fakeSpotAccount.end(orderId, 'EXPIRED');

    expect(await cancel()).toEqual({ status: 'EXECUTED' });
    expect(await cancel()).toEqual({ status: 'EXECUTED' });

    expect(await rows()).toEqual({ order: 'EXPIRED', trades: THE_PART });
  });

  it('the same with one trade when the account events tell it too, before and after', async () => {
    fillAPart();
    await streamReports();

    await Promise.all([cancel(), streamReports()]);
    await streamReports();

    expect(await rows()).toEqual({ order: 'CANCELED', trades: [...THE_PART, ['cancelled', QUANTITY - 0.005, PRICE]] });
  });

  it('not confirmed, when how the order ended cannot be read, and leaves the entry waiting', async () => {
    fillAPart();
    fakeSpotAccount.refuseNext('getOrder', EXCHANGE_FAILURE);

    expect(await cancel()).toEqual(NOT_CONFIRMED);
    expect(await rows()).toEqual({ order: 'NEW', trades: [['pending', QUANTITY, PRICE]] });

    await streamReports();
    expect(await rows()).toEqual({ order: 'CANCELED', trades: THE_PART });
  });
});
