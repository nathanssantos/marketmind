import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storedRow } from '../../../__tests__/helpers/stored-row';
import { tradeExecutions, wallets, type TradeExecution, type Wallet } from '../../../db/schema';
import { logger } from '../../../logging/logger';
import { updateStopLossOrder } from '../../protection/protection-orders';
import { getWebSocketService } from '../../websocket';
import { applyStopLossUpdate } from '../trailing-stop-apply';

const { rowsByTable, storeChanges } = vi.hoisted(() => ({
  rowsByTable: new Map<unknown, object[]>(),
  storeChanges: vi.fn<(changes: object) => void>(),
}));

vi.mock('../../../db', () => ({
  db: {
    select: () => ({ from: (table: unknown) => ({ where: () => ({ limit: () => Promise.resolve(rowsByTable.get(table) ?? []) }) }) }),
    update: (table: unknown) => ({
      set: (changes: object) => {
        storeChanges(changes);
        const written = (rowsByTable.get(table) ?? []).map((row) => ({ ...row, ...changes }));
        return { where: () => Object.assign(Promise.resolve(), { returning: () => Promise.resolve(written) }) };
      },
    }),
  },
}));

vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../spot/spot-protection', () => ({ changeSpotProtection: vi.fn() }));
vi.mock('../../protection/protection-orders', () => ({ updateStopLossOrder: vi.fn() }));
vi.mock('../../websocket', () => ({ getWebSocketService: vi.fn() }));

const LONG_STOPS = { newStopLoss: 101, oldStopLoss: 95 };
const SHORT_STOPS = { newStopLoss: 99, oldStopLoss: 105 };

const screen = { emitTradeNotification: vi.fn(), emitPositionUpdate: vi.fn(), emitNotification: vi.fn() };

const openTrade = (values: Partial<TradeExecution> = {}, walletType: Wallet['walletType'] = 'paper'): TradeExecution => {
  const execution = storedRow(tradeExecutions, {
    id: 'exec-1', walletId: 'wallet-1', symbol: 'BTCUSDT', side: 'LONG', entryPrice: '100', quantity: '0.1',
    stopLoss: values.side === 'SHORT' ? '105' : '95', status: 'open', marketType: 'FUTURES', ...values,
  });
  rowsByTable.set(tradeExecutions, [execution]);
  rowsByTable.set(wallets, [storedRow(wallets, { id: 'wallet-1', walletType, marketType: 'FUTURES' })]);
  return execution;
};

beforeEach(() => {
  vi.clearAllMocks();
  rowsByTable.clear();
  vi.mocked(getWebSocketService).mockReturnValue(screen as never);
});

describe('stop moved on a paper wallet', () => {
  it('stores the new stop, tells the screen and sends nothing to the exchange', async () => {
    const execution = openTrade({ stopLossAlgoId: '12345', stopLossIsAlgo: true });

    expect(await applyStopLossUpdate({ execution, ...LONG_STOPS })).toBe(true);

    expect(storeChanges).toHaveBeenCalledWith(expect.objectContaining({ stopLoss: '101' }));
    expect(updateStopLossOrder).not.toHaveBeenCalled();
    expect(screen.emitPositionUpdate).toHaveBeenCalledWith('wallet-1', expect.objectContaining({ id: 'exec-1', status: 'open', stopLoss: '101' }));
  });

  it.each([
    ['a LONG', 'LONG', LONG_STOPS, /^Long BTCUSDT: 95\S* → 101/],
    ['a SHORT', 'SHORT', SHORT_STOPS, /^Short BTCUSDT: 105\S* → 99/],
    ['a trade that had no stop', 'LONG', { ...LONG_STOPS, oldStopLoss: null }, /^Long BTCUSDT: - → 101/],
  ] as const)('announces the move of %s', async (_trade, side, stops, body) => {
    await applyStopLossUpdate({ execution: openTrade({ side }), ...stops });

    expect(screen.emitTradeNotification).toHaveBeenCalledWith('wallet-1', expect.objectContaining({
      type: 'TRAILING_STOP_UPDATED', title: 'Trailing Stop', urgency: 'low', body: expect.stringMatching(body),
    }));
  });

  it('stores the new stop with no screen connected', async () => {
    vi.mocked(getWebSocketService).mockReturnValue(null);

    expect(await applyStopLossUpdate({ execution: openTrade(), ...LONG_STOPS })).toBe(true);
    expect(storeChanges).toHaveBeenCalledWith(expect.objectContaining({ stopLoss: '101' }));
  });
});

describe('best price stored with the move', () => {
  it.each([
    ['LONG', LONG_STOPS, 110, { highestPriceSinceTrailingActivation: '110' }],
    ['SHORT', SHORT_STOPS, 90, { lowestPriceSinceTrailingActivation: '90' }],
  ] as const)('stores the time and the price of the first activation of a %s', async (side, stops, currentExtremePrice, extreme) => {
    await applyStopLossUpdate({ execution: openTrade({ side }), ...stops, isFirstActivation: true, currentExtremePrice });

    expect(storeChanges).toHaveBeenCalledWith(expect.objectContaining({ ...extreme, trailingActivatedAt: expect.any(Date) }));
    expect(logger.info).toHaveBeenCalledWith({ executionId: 'exec-1', currentExtremePrice }, expect.stringContaining('First activation'));
  });

  it.each([
    ['a new high of a LONG', 'LONG', LONG_STOPS, { highestPriceSinceTrailingActivation: '100' }, 110, { highestPriceSinceTrailingActivation: '110' }],
    ['a new low of a SHORT', 'SHORT', SHORT_STOPS, { lowestPriceSinceTrailingActivation: '90' }, 85, { lowestPriceSinceTrailingActivation: '85' }],
  ] as const)('replaces the stored price with %s', async (_extreme, side, stops, stored, currentExtremePrice, extreme) => {
    await applyStopLossUpdate({ execution: openTrade({ side, ...stored }), ...stops, isFirstActivation: false, currentExtremePrice });

    expect(storeChanges).toHaveBeenCalledWith(expect.objectContaining(extreme));
    expect(storeChanges).not.toHaveBeenCalledWith(expect.objectContaining({ trailingActivatedAt: expect.anything() }));
  });

  it.each([
    ['LONG', LONG_STOPS, { highestPriceSinceTrailingActivation: '120' }, 110, 'highestPriceSinceTrailingActivation'],
    ['SHORT', SHORT_STOPS, { lowestPriceSinceTrailingActivation: '80' }, 85, 'lowestPriceSinceTrailingActivation'],
  ] as const)('keeps the better price already stored for a %s', async (side, stops, stored, currentExtremePrice, column) => {
    await applyStopLossUpdate({ execution: openTrade({ side, ...stored }), ...stops, isFirstActivation: false, currentExtremePrice });

    expect(storeChanges.mock.calls[0]?.[0]).not.toHaveProperty(column);
  });
});

describe('stop moved on a live futures wallet', () => {
  it('replaces the order on the exchange and stores the id and the kind of the new one', async () => {
    vi.mocked(updateStopLossOrder).mockResolvedValue({ algoId: '99999', isAlgoOrder: true });

    const applied = await applyStopLossUpdate({ execution: openTrade({ stopLossAlgoId: '12345', stopLossIsAlgo: false }, 'live'), ...LONG_STOPS });

    expect(applied).toBe(true);
    expect(updateStopLossOrder).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'BTCUSDT', side: 'LONG', quantity: 0.1, triggerPrice: 101, marketType: 'FUTURES', currentAlgoId: '12345', executionId: 'exec-1',
    }));
    expect(storeChanges).toHaveBeenCalledWith(expect.objectContaining({
      stopLoss: '101', stopLossAlgoId: '99999', stopLossOrderId: null, stopLossIsAlgo: true,
    }));
  });

  it('moves nothing when the trade has no stop order', async () => {
    const applied = await applyStopLossUpdate({ execution: openTrade({ stopLossAlgoId: null, stopLossIsAlgo: true }, 'live'), ...LONG_STOPS });

    expect(applied).toBe(false);
    expect(updateStopLossOrder).not.toHaveBeenCalled();
    expect(storeChanges).not.toHaveBeenCalled();
  });

  it('leaves the stored stop untouched and only warns that it was not moved when the exchange refuses', async () => {
    vi.mocked(updateStopLossOrder).mockRejectedValue(new Error('Binance error'));

    const applied = await applyStopLossUpdate({ execution: openTrade({ stopLossAlgoId: '12345', stopLossIsAlgo: true }, 'live'), ...LONG_STOPS });

    expect(applied).toBe(false);
    expect(storeChanges).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ executionId: 'exec-1' }), expect.stringContaining('Failed to update SL order'));
    expect(screen.emitNotification.mock.calls).toEqual([['wallet-1', expect.objectContaining({ title: 'Trailing stop not moved' })]]);
    expect(screen.emitTradeNotification).not.toHaveBeenCalled();
    expect(screen.emitPositionUpdate).not.toHaveBeenCalled();
  });
});
