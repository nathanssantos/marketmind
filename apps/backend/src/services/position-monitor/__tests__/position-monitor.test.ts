import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storedRow } from '../../../__tests__/helpers/stored-row';
import { tradeExecutions, wallets, type TradeExecution } from '../../../db/schema';
import { PositionMonitorService } from '..';
import { executeExit } from '../exit-execution';

const { storedWallets } = vi.hoisted(() => ({ storedWallets: vi.fn() }));

vi.mock('../../../db', () => ({ db: { select: () => ({ from: () => ({ where: () => ({ limit: storedWallets }) }) }) } }));
vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: String,
}));
vi.mock('../exit-execution', () => ({ executeExit: vi.fn() }));

const tradeOf = (id: string, values: Partial<TradeExecution> = {}): TradeExecution => storedRow(tradeExecutions, {
  id, walletId: 'wallet-1', symbol: 'BTCUSDT', side: 'LONG', entryPrice: '100000', quantity: '0.1', status: 'open', marketType: 'FUTURES', ...values,
});

const heldOn = (walletType: 'paper' | 'live'): void => {
  storedWallets.mockResolvedValue([storedRow(wallets, { id: 'wallet-1', walletType })]);
};

const exitsAt = async (trades: TradeExecution[], price: number): Promise<unknown[]> => {
  vi.mocked(executeExit).mockClear();
  await new PositionMonitorService().checkPositionGroupByPrice(trades, price);
  return vi.mocked(executeExit).mock.calls.map(([{ id }, , reason]) => [id, reason]);
};

const LONGS = [
  tradeOf('far', { stopLoss: '94000', takeProfit: '112000' }),
  tradeOf('near', { stopLoss: '96000', takeProfit: '108000' }),
  tradeOf('bare'),
];
const SHORTS = [
  tradeOf('far', { side: 'SHORT', stopLoss: '106000', takeProfit: '88000' }),
  tradeOf('near', { side: 'SHORT', stopLoss: '104000', takeProfit: '92000' }),
  tradeOf('bare', { side: 'SHORT' }),
];

const wholeGroup = (reason: string) => [['far', reason], ['near', reason], ['bare', reason]];

beforeEach(() => {
  heldOn('paper');
});

describe('checkPositionGroupByPrice', () => {
  it.each([
    ['LONG', 'on its tightest stop', LONGS, 96_000, wholeGroup('STOP_LOSS')],
    ['LONG', 'just above its tightest stop', LONGS, 96_000.01, []],
    ['LONG', 'just below its nearest target', LONGS, 107_999.99, []],
    ['LONG', 'on its nearest target', LONGS, 108_000, wholeGroup('TAKE_PROFIT')],
    ['SHORT', 'on its tightest stop', SHORTS, 104_000, wholeGroup('STOP_LOSS')],
    ['SHORT', 'just below its tightest stop', SHORTS, 103_999.99, []],
    ['SHORT', 'just above its nearest target', SHORTS, 92_000.01, []],
    ['SHORT', 'on its nearest target', SHORTS, 92_000, wholeGroup('TAKE_PROFIT')],
  ])('closes the whole paper %s position %s', async (_side, _price, trades, price, exits) => {
    expect(await exitsAt(trades, price)).toEqual(exits);
  });

  it('exits at the price that crossed the level, not at the level', async () => {
    await exitsAt(LONGS, 95_000);

    expect(executeExit).toHaveBeenCalledWith(LONGS[0], 95_000, 'STOP_LOSS');
  });

  it.each([
    ['has no stop or target', [tradeOf('bare')]],
    ['has no trade', []],
  ])('never closes a position that %s', async (_state, trades) => {
    expect(await exitsAt(trades, 1)).toEqual([]);
  });

  it('leaves a paper position to its orders when every trade has one', async () => {
    const guarded = tradeOf('guarded', { stopLoss: '96000', stopLossAlgoId: 'algo-1' });

    expect(await exitsAt([guarded], 96_000)).toEqual([]);
    expect(await exitsAt([guarded, ...LONGS], 96_000)).toHaveLength(4);
  });

  it('closes on a live wallet only the trades whose own level was crossed with no order on the exchange', async () => {
    heldOn('live');
    const guarded = tradeOf('guarded', { stopLoss: '96000', stopLossOrderId: 'order-1' });

    expect(await exitsAt([...LONGS, guarded], 96_000)).toEqual([['near', 'STOP_LOSS']]);
    expect(await exitsAt([...LONGS, guarded], 108_000)).toEqual([['near', 'TAKE_PROFIT']]);
    expect(await exitsAt([...SHORTS, guarded], 104_000)).toEqual([['near', 'STOP_LOSS']]);
    expect(await exitsAt([...SHORTS, guarded], 92_000)).toEqual([['near', 'TAKE_PROFIT']]);
  });
});

describe('groupExecutionsByPosition', () => {
  it('puts together the trades of the same wallet, market, symbol and side', () => {
    const trades = [
      tradeOf('first'),
      tradeOf('second'),
      tradeOf('other-side', { side: 'SHORT' }),
      tradeOf('other-symbol', { symbol: 'ETHUSDT' }),
      tradeOf('other-market', { marketType: 'SPOT' }),
      tradeOf('other-wallet', { walletId: 'wallet-2' }),
    ];

    const groups = [...new PositionMonitorService().groupExecutionsByPosition(trades).values()];

    expect(groups.map((group) => group.map(({ id }) => id))).toEqual([['first', 'second'], ['other-side'], ['other-symbol'], ['other-market'], ['other-wallet']]);
    expect(groups[0]?.[0]).toBe(trades[0]);
  });

  it('has no group without trades', () => {
    expect(new PositionMonitorService().groupExecutionsByPosition([]).size).toBe(0);
  });
});
