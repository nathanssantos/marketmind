import type { USDMClient } from 'binance';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';

const exchange = vi.hoisted(() => ({ getAllTradeFeesForPosition: vi.fn() }));

vi.mock('../binance/binance-futures-client', () => ({
  getAllTradeFeesForPosition: exchange.getAllTradeFeesForPosition,
}));

const { resolveOrphanedExecutionExit } = await import('../executions/orphaned-execution-exit');

const OPENED_AT = new Date('2026-01-15T12:00:00.000Z');
const ENTRY_PRICE = 50000;
const STOP_FILL_PRICE = 49000;
const QUANTITY = 0.1;
const STORED_ENTRY_FEE = 2;
const FEE_OF_AN_ADD = 1.5;
const LOSS_AT_THE_STOP = -100;
const PNL_DECIMALS = 8;

const client = {} as USDMClient;

const executionWith = (overrides: Partial<TradeExecution> = {}): TradeExecution =>
  ({
    id: 'exec-1',
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryPrice: String(ENTRY_PRICE),
    quantity: String(QUANTITY),
    entryFee: String(STORED_ENTRY_FEE),
    accumulatedFunding: '0',
    partialClosePnl: '0',
    leverage: 10,
    entryOrderId: '111',
    exitOrderId: null,
    openedAt: OPENED_AT,
    createdAt: OPENED_AT,
    ...overrides,
  }) as TradeExecution;

const exchangeFills = (fills: { entryFee: number; exitFee: number; exitPrice: number }) =>
  exchange.getAllTradeFeesForPosition.mockResolvedValue({
    ...fills,
    totalFees: fills.entryFee + fills.exitFee,
    entryPrice: ENTRY_PRICE,
    realizedPnl: LOSS_AT_THE_STOP,
  });

describe('resolveOrphanedExecutionExit', () => {
  beforeEach(() => {
    exchange.getAllTradeFeesForPosition.mockReset();
  });

  it('takes the exit price and both fees from the exchange fills of an execution that stores no entry fee', async () => {
    exchangeFills({ entryFee: 2.1, exitFee: 1.96, exitPrice: STOP_FILL_PRICE });

    const exit = await resolveOrphanedExecutionExit(client, executionWith({ entryFee: null }));

    expect(exit.exitPrice).toBe(STOP_FILL_PRICE);
    expect(exit.entryFee).toBe(2.1);
    expect(exit.exitFee).toBe(1.96);
    expect(exit.totalFees).toBeCloseTo(4.06, PNL_DECIMALS);
    expect(exit.pnl).toBeCloseTo(LOSS_AT_THE_STOP - 4.06, PNL_DECIMALS);
  });

  it('keeps the stored entry fee, which carries the fee of an add, over the fee of the first entry order', async () => {
    const storedEntryFee = STORED_ENTRY_FEE + FEE_OF_AN_ADD;
    exchangeFills({ entryFee: STORED_ENTRY_FEE, exitFee: 1.96, exitPrice: STOP_FILL_PRICE });

    const exit = await resolveOrphanedExecutionExit(client, executionWith({ entryFee: String(storedEntryFee) }));

    expect(exit.entryFee).toBe(storedEntryFee);
    expect(exit.exitFee).toBe(1.96);
    expect(exit.totalFees).toBeCloseTo(storedEntryFee + 1.96, PNL_DECIMALS);
    expect(exit.pnl).toBeCloseTo(LOSS_AT_THE_STOP - storedEntryFee - 1.96, PNL_DECIMALS);
  });

  it('asks the exchange for the fills of this execution only: its symbol, side, opening time and order ids', async () => {
    exchangeFills({ entryFee: 2, exitFee: 1.96, exitPrice: STOP_FILL_PRICE });

    await resolveOrphanedExecutionExit(client, executionWith({ exitOrderId: '222' }));

    expect(exchange.getAllTradeFeesForPosition.mock.calls).toEqual([
      [{ client, symbol: 'BTCUSDT', side: 'LONG', openedAt: OPENED_AT.getTime(), entryOrderId: '111', exitOrderId: '222' }],
    ]);
  });

  it('keeps the stored entry fee when the fills carry no entry fee', async () => {
    exchangeFills({ entryFee: 0, exitFee: 1.96, exitPrice: STOP_FILL_PRICE });

    const exit = await resolveOrphanedExecutionExit(client, executionWith());

    expect(exit.entryFee).toBe(STORED_ENTRY_FEE);
    expect(exit.pnl).toBeCloseTo(LOSS_AT_THE_STOP - STORED_ENTRY_FEE - 1.96, PNL_DECIMALS);
  });

  it('adds the funding and the PnL of earlier partial closes', async () => {
    exchangeFills({ entryFee: 2, exitFee: 1.96, exitPrice: STOP_FILL_PRICE });

    const exit = await resolveOrphanedExecutionExit(
      client,
      executionWith({ accumulatedFunding: '-0.5', partialClosePnl: '10' }),
    );

    expect(exit.pnl).toBeCloseTo(LOSS_AT_THE_STOP - 2 - 1.96 - 0.5 + 10, PNL_DECIMALS);
  });

  it.each([
    ['the exchange has no fill for the execution', () => exchange.getAllTradeFeesForPosition.mockResolvedValue(null)],
    ['the fills hold no closing trade', () => exchangeFills({ entryFee: 2, exitFee: 0, exitPrice: 0 })],
    ['reading the fills fails', () => exchange.getAllTradeFeesForPosition.mockRejectedValue(new Error('exchange unreachable'))],
  ])('reports an unknown exit, with no PnL and the stored entry fee, when %s', async (_case, arrange) => {
    arrange();

    const exit = await resolveOrphanedExecutionExit(client, executionWith());

    expect(exit).toEqual({ exitPrice: 0, pnl: 0, pnlPercent: 0, totalFees: 0, entryFee: STORED_ENTRY_FEE, exitFee: 0 });
  });
});
