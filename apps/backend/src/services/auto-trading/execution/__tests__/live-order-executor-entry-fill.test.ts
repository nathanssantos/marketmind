import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getOrderEntryFee: vi.fn(),
  placeProtectionOrders: vi.fn(),
  placeSingleStopLoss: vi.fn(),
  handleFailedProtection: vi.fn(),
}));

vi.mock('../../../auto-trading', () => ({
  autoTradingService: {
    setFuturesLeverage: vi.fn(),
    setFuturesMarginType: vi.fn(),
    executeBinanceOrder: vi.fn().mockResolvedValue({ orderId: '111', price: '0', executedQty: '0.1' }),
  },
}));

vi.mock('../../../position-monitor', () => ({ positionMonitorService: { getCurrentPrice: async () => 50_000 } }));

vi.mock('../../../../exchange', () => ({ getFuturesClient: () => ({ getOrderEntryFee: mocks.getOrderEntryFee, getPosition: async () => null }) }));

vi.mock('../../../trading/automatic-entry-record', () => ({
  openTradesAddUpToPosition: async () => true,
  sendAutomaticEntry: ({ send }: { send: () => Promise<unknown> }) => send(),
}));

vi.mock('../../../trading/intended-entry', () => ({ storeIntendedEntry: vi.fn(), forgetIntendedEntry: vi.fn() }));

vi.mock('../protection-order-handler', () => ({
  protectionOrderHandler: {
    placeProtectionOrders: mocks.placeProtectionOrders,
    placeSingleStopLoss: mocks.placeSingleStopLoss,
    handleFailedProtection: mocks.handleFailedProtection,
  },
}));

vi.mock('../utils', () => ({ log: vi.fn() }));

vi.mock('../../../database/walletQueries', () => ({ isWalletActive: async () => true, isAutoTradingEnabled: async () => true }));

import { executeLiveOrder } from '../live-order-executor';

const logBuffer = { addRejection: vi.fn(), warn: vi.fn() } as never;

const PLACED = { stopLossOrderId: null, takeProfitOrderId: null, stopLossAlgoId: 'stop-1', takeProfitAlgoId: null, stopLossIsAlgo: true, takeProfitIsAlgo: false, orderListId: null };
const NOT_PLACED = { ...PLACED, stopLossAlgoId: null, stopLossIsAlgo: false };
const FILL = { entryFee: 2, avgPrice: 50100, totalQty: 0.1, commissionAsset: 'USDT' };

const enter = (takeProfit?: number) =>
  executeLiveOrder({
    watcher: { symbol: 'BTCUSDT', marketType: 'FUTURES' } as never,
    setup: { direction: 'LONG', entryPrice: 50000, stopLoss: 48000 } as never,
    effectiveTakeProfit: takeProfit,
    wallet: { id: 'wallet-1' } as never,
    config: { leverage: null } as never,
    dynamicSize: { quantity: 0.1, sizePercent: 100 },
    executionId: 'exec-1',
    setupId: 'setup-1',
    orderType: 'MARKET',
    useLimit: false,
    logBuffer,
  });

describe('entry fill of an automatic trade', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOrderEntryFee.mockResolvedValue(FILL);
    mocks.placeProtectionOrders.mockResolvedValue(PLACED);
    mocks.placeSingleStopLoss.mockResolvedValue(PLACED);
    mocks.handleFailedProtection.mockResolvedValue({ shouldReturn: true });
  });

  it.each([
    ['stop', undefined, mocks.placeSingleStopLoss],
    ['stop and target', 53000, mocks.placeProtectionOrders],
  ])('does not hold back the %s while the fee is read', async (_legs, takeProfit, place) => {
    let answerFee: (fill: typeof FILL) => void = () => undefined;
    mocks.getOrderEntryFee.mockReturnValue(new Promise((resolve) => { answerFee = resolve; }));

    const entry = enter(takeProfit);
    await vi.waitFor(() => expect(place).toHaveBeenCalledTimes(1));
    answerFee(FILL);

    expect(await entry).toMatchObject({ actualEntryPrice: 50100, actualEntryFee: 2, stopLossAlgoId: 'stop-1' });
  });

  it.each([undefined, 53000])('gives the fill price to the handling of a refused stop, target %s', async (takeProfit) => {
    mocks.placeProtectionOrders.mockResolvedValue(NOT_PLACED);
    mocks.placeSingleStopLoss.mockResolvedValue(NOT_PLACED);

    expect(await enter(takeProfit)).toBeNull();

    expect(mocks.handleFailedProtection).toHaveBeenCalledWith(expect.objectContaining({ actualEntryPrice: 50100 }));
  });

  it('keeps the trade and its stop when the fee cannot be read', async () => {
    mocks.getOrderEntryFee.mockRejectedValue(new Error('exchange unavailable'));

    expect(await enter()).toMatchObject({ actualEntryPrice: 50000, actualEntryFee: null, stopLossAlgoId: 'stop-1' });
  });

  it('leaves the fee to the close when it could not be converted', async () => {
    mocks.getOrderEntryFee.mockResolvedValue({ ...FILL, entryFee: 0.004, commissionAsset: 'BNB' });

    expect(await enter()).toMatchObject({ actualEntryPrice: 50100, actualEntryFee: null });
  });
});
