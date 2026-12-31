import { beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf, line } from '../../../__tests__/helpers/candles';
import { ROTATION_FILTERS } from '../../../constants';
import { DynamicSymbolRotationService, getDynamicSymbolRotationService, type RotationConfig, type RotationResult } from '../dynamic-symbol-rotation';
import { outputRotationResults } from '../watcher-batch-logger';

const { watchedRows, findKlines, getSymbolScores, affordableSymbols, listSymbolsInAutomaticTrades } = vi.hoisted(() => ({
  watchedRows: vi.fn(),
  findKlines: vi.fn(),
  getSymbolScores: vi.fn(),
  affordableSymbols: vi.fn(),
  listSymbolsInAutomaticTrades: vi.fn(),
}));

vi.mock('../../../db', () => ({
  db: { select: () => ({ from: () => ({ where: watchedRows }) }), query: { klines: { findMany: findKlines } } },
}));
vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: String,
}));
vi.mock('../opportunity-scoring', () => ({ getOpportunityScoringService: () => ({ getSymbolScores }) }));
vi.mock('../min-notional-filter', () => ({ getMinNotionalFilterService: () => ({ affordableSymbols }) }));
vi.mock('../../database/tradeExecutionQueries', () => ({ tradeExecutionQueries: { listSymbolsInAutomaticTrades } }));
vi.mock('../watcher-batch-logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../watcher-batch-logger')>()),
  outputRotationResults: vi.fn(),
}));

const WALLET = 'wallet-1';
const USER = 'user-1';

const scoreOf = (symbol: string, compositeScore: number, priceChange24h: number) => ({ symbol, compositeScore, rawData: { priceChange24h } });

const SCORES = [
  scoreOf('BTCUSDT', 95, 2.5),
  scoreOf('ETHUSDT', 90, -1.2),
  scoreOf('SOLUSDT', 85, 4),
  scoreOf('DOGEUSDT', 80, -3.5),
  scoreOf('XRPUSDT', 75, 1),
  scoreOf('ADAUSDT', 70, -0.5),
  scoreOf('LINKUSDT', 65, 3),
  scoreOf('DOTUSDT', 60, -2),
  scoreOf('AVAXUSDT', 55, 0),
  scoreOf('UNIUSDT', 50, -4),
];
const RANKED = SCORES.map(({ symbol }) => symbol);

const scoresWithout = (...symbols: string[]) => SCORES.filter(({ symbol }) => !symbols.includes(symbol));
const scoresBehindNewCoins = (count: number) => [...Array.from({ length: count }, (_, index) => scoreOf(`NEW${index}USDT`, 99, 0)), ...SCORES];

const CONFIG: RotationConfig = { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' };

let service: DynamicSymbolRotationService;

const watch = (...symbols: string[]): void => {
  watchedRows.mockResolvedValue(symbols.map((symbol) => ({ symbol })));
};

const rotate = (changes: Partial<RotationConfig> = {}): Promise<RotationResult> => service.executeRotation(WALLET, USER, { ...CONFIG, ...changes });

const coinsOf = ({ added, removed, kept }: RotationResult) => ({ added, removed, kept });

beforeEach(() => {
  vi.clearAllMocks();
  watch();
  getSymbolScores.mockReset().mockResolvedValue(SCORES);
  listSymbolsInAutomaticTrades.mockReset().mockResolvedValue([]);
  service = new DynamicSymbolRotationService();
});

describe('filling the places', () => {
  it.each([
    ['none is watched', [], 5, { added: RANKED.slice(0, 5), kept: [] }],
    ['some are watched', RANKED.slice(0, 3), 5, { added: RANKED.slice(3, 5), kept: RANKED.slice(0, 3) }],
    ['the limit grew', RANKED.slice(0, 8), 10, { added: RANKED.slice(8), kept: RANKED.slice(0, 8) }],
    ['every place is taken', RANKED.slice(0, 5), 5, { added: [], kept: RANKED.slice(0, 5) }],
  ])('adds the best coins up to the limit when %s', async (_state, watched, limit, coins) => {
    watch(...watched);

    expect(coinsOf(await rotate({ limit }))).toEqual({ ...coins, removed: [] });
  });

  it('ranks the coins by score whatever the order they arrive in', async () => {
    getSymbolScores.mockResolvedValue([...SCORES].reverse());

    expect((await rotate({ limit: 3 })).added).toEqual(RANKED.slice(0, 3));
  });

  it('gives the place of a coin that left the ranking to the next one', async () => {
    getSymbolScores.mockResolvedValueOnce([...SCORES, scoreOf('OLDUSDT', 40, 0)]);
    watch('BTCUSDT', 'OLDUSDT', 'ETHUSDT');
    await rotate();

    expect(coinsOf(await rotate())).toEqual({ added: ['SOLUSDT', 'DOGEUSDT', 'XRPUSDT'], removed: ['OLDUSDT'], kept: ['BTCUSDT', 'ETHUSDT'] });
  });

  it('drops the worst ranked coins when more are watched than the limit', async () => {
    watch('UNKNOWNUSDT', 'SOLUSDT', 'ETHUSDT', 'BTCUSDT');

    expect(coinsOf(await rotate({ limit: 2 }))).toEqual({ added: [], removed: ['SOLUSDT', 'UNKNOWNUSDT'], kept: ['BTCUSDT', 'ETHUSDT'] });
  });

  it.each([
    [ROTATION_FILTERS.HYSTERESIS_THRESHOLD - 1, []],
    [ROTATION_FILTERS.HYSTERESIS_THRESHOLD, ['ETHUSDT']],
  ])('after a fall of %i places removes %j', async (places, removed) => {
    watch('ETHUSDT');
    await rotate();
    getSymbolScores.mockResolvedValue(scoresBehindNewCoins(places));

    expect((await rotate()).removed).toEqual(removed);
  });

  it('keeps the watched coins when no coin is left to rank', async () => {
    watch('BTCUSDT', 'ETHUSDT');
    await rotate();
    getSymbolScores.mockResolvedValue([]);

    expect(coinsOf(await rotate())).toEqual({ added: [], removed: [], kept: ['BTCUSDT', 'ETHUSDT'] });
  });

  it('changes nothing when the scores cannot be read', async () => {
    watch('BTCUSDT');
    getSymbolScores.mockRejectedValue(new Error('scoring failed'));

    expect(await rotate()).toMatchObject({ added: [], removed: [], kept: [], keptForTheirTrade: [], targetLimit: 5, btcTrend: 'NEUTRAL', isChoppyMarket: false });
  });
});

describe('choosing the candidates', () => {
  it('never adds an excluded coin', async () => {
    expect((await rotate({ limit: 3, excludedSymbols: ['BTCUSDT', 'ETHUSDT'] })).added).toEqual(['SOLUSDT', 'DOGEUSDT', 'XRPUSDT']);
  });

  it('removes a watched coin that was excluded, also on the first rotation after a restart', async () => {
    watch('BTCUSDT', 'ETHUSDT');

    expect(coinsOf(await rotate({ limit: 2, excludedSymbols: ['ETHUSDT'] }))).toEqual({ added: ['SOLUSDT'], removed: ['ETHUSDT'], kept: ['BTCUSDT'] });
  });

  it('leaves out a coin whose minimum order is above the value of the orders', async () => {
    affordableSymbols.mockResolvedValue({ eligibleSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'], excludedSymbols: ['DOGEUSDT'] });

    const result = await rotate({ orderBudget: { walletBalance: 100, positionSizePercent: 5 } });

    expect(result).toMatchObject({ added: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'], skippedInsufficientCapital: ['DOGEUSDT'] });
    expect(affordableSymbols).toHaveBeenCalledWith({ symbols: RANKED, walletBalance: 100, positionSizePercent: 5, marketType: 'FUTURES' });
  });

  it.each([
    ['two', undefined, 10],
    ['four', { walletBalance: 100, positionSizePercent: 5 }, 20],
  ])('reads %s candidates per place', async (_count, orderBudget, candidates) => {
    affordableSymbols.mockResolvedValue({ eligibleSymbols: RANKED, excludedSymbols: [] });

    await rotate({ orderBudget });

    expect(getSymbolScores).toHaveBeenCalledWith('FUTURES', candidates);
  });

  it.each([
    [undefined, 'auto', RANKED.slice(0, 5)],
    ['auto', 'auto', RANKED.slice(0, 5)],
    ['long_only', 'long_only', ['BTCUSDT', 'SOLUSDT', 'XRPUSDT', 'LINKUSDT', 'AVAXUSDT']],
    ['short_only', 'short_only', ['ETHUSDT', 'DOGEUSDT', 'ADAUSDT', 'DOTUSDT', 'UNIUSDT']],
  ] as const)('with direction %s ranks as %s', async (directionMode, usedMode, added) => {
    expect(await rotate({ directionMode })).toMatchObject({ added, directionMode: usedMode });
  });

  it('leaves the scores it was given untouched', async () => {
    await rotate({ directionMode: 'long_only' });

    expect(SCORES[1]?.compositeScore).toBe(90);
  });

  it('tells the trend of bitcoin when the correlation filter is on', async () => {
    const rising = candlesOf(line({ count: 40, from: 40_000, step: 10 }), { interval: '1h' });
    findKlines.mockResolvedValue(rising.map((candle) => ({ ...candle, openTime: new Date(candle.openTime), closeTime: new Date(candle.closeTime) })).reverse());

    expect((await rotate({ useBtcCorrelationFilter: true })).btcTrend).toBe('BULLISH');
  });
});

describe('coins with an open automatic trade', () => {
  const TWO_PLACES = { limit: 2 };

  it('keeps the coin that lost its place until the trade closes, and then removes it', async () => {
    watch('BTCUSDT', 'ETHUSDT');
    await rotate(TWO_PLACES);
    getSymbolScores.mockResolvedValue(scoresWithout('ETHUSDT'));
    listSymbolsInAutomaticTrades.mockResolvedValueOnce(['ETHUSDT']).mockResolvedValueOnce(['ETHUSDT']);

    for (const _run of ['first', 'second']) {
      expect(await rotate(TWO_PLACES)).toMatchObject({ added: [], removed: [], kept: ['BTCUSDT', 'ETHUSDT'], keptForTheirTrade: ['ETHUSDT'] });
    }

    expect(await rotate(TWO_PLACES)).toMatchObject({ added: ['SOLUSDT'], removed: ['ETHUSDT'], kept: ['BTCUSDT'], keptForTheirTrade: [] });
  });

  it('removes the coin after the close also when it only fell in the ranking', async () => {
    watch('ETHUSDT');
    await rotate(TWO_PLACES);
    getSymbolScores.mockResolvedValue(scoresBehindNewCoins(ROTATION_FILTERS.HYSTERESIS_THRESHOLD));
    listSymbolsInAutomaticTrades.mockResolvedValueOnce(['ETHUSDT']);

    expect((await rotate(TWO_PLACES)).removed).toEqual([]);
    expect((await rotate(TWO_PLACES)).removed).toEqual(['ETHUSDT']);
  });

  it('still knows after a restart that the coin in trade is far from the ranking', async () => {
    watch('ETHUSDT');
    getSymbolScores.mockResolvedValue(scoresBehindNewCoins(ROTATION_FILTERS.HYSTERESIS_THRESHOLD + 2));
    listSymbolsInAutomaticTrades.mockResolvedValueOnce(['ETHUSDT']).mockResolvedValueOnce(['ETHUSDT']);

    for (const _run of ['first', 'second']) expect((await rotate(TWO_PLACES)).keptForTheirTrade).toEqual(['ETHUSDT']);
  });

  it('keeps an excluded coin while its trade is open', async () => {
    const excluding = { ...TWO_PLACES, excludedSymbols: ['ETHUSDT'] };
    watch('BTCUSDT', 'ETHUSDT');
    listSymbolsInAutomaticTrades.mockResolvedValueOnce(['ETHUSDT']);

    expect((await rotate(excluding)).removed).toEqual([]);
    expect((await rotate(excluding)).removed).toEqual(['ETHUSDT']);
  });

  it('does not hold back a coin in trade that is still in the ranking', async () => {
    watch('BTCUSDT', 'ETHUSDT');
    listSymbolsInAutomaticTrades.mockResolvedValueOnce(['ETHUSDT']);

    expect((await rotate(TWO_PLACES)).keptForTheirTrade).toEqual([]);
  });

  it('keeps every coin in trade even with fewer places than trades', async () => {
    watch('BTCUSDT', 'ETHUSDT', 'SOLUSDT');
    listSymbolsInAutomaticTrades.mockResolvedValueOnce(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

    const { added, removed, kept } = await rotate(TWO_PLACES);

    expect({ added, removed }).toEqual({ added: [], removed: [] });
    expect([...kept].sort()).toEqual(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  });

  it('drops another coin when there are more coins than places', async () => {
    watch('BTCUSDT', 'ETHUSDT', 'UNIUSDT');
    listSymbolsInAutomaticTrades.mockResolvedValueOnce(['UNIUSDT']);

    expect(await rotate(TWO_PLACES)).toMatchObject({ removed: ['ETHUSDT'], kept: ['UNIUSDT', 'BTCUSDT'] });
  });
});

describe('what a rotation leaves behind', () => {
  it('writes the outcome to the rotation log', async () => {
    watch('BTCUSDT', 'UNKNOWNUSDT');

    await rotate({ limit: 1 });

    expect(outputRotationResults).toHaveBeenCalledWith(expect.objectContaining({
      marketType: 'FUTURES', targetCount: 1, slotsAvailable: 0, currentSymbols: ['BTCUSDT', 'UNKNOWNUSDT'], optimalSymbols: ['BTCUSDT'], added: [], removed: ['UNKNOWNUSDT'], kept: 1,
    }));
  });

  it('remembers the latest rotations of each wallet, newest first', async () => {
    for (const limit of [1, 2, 3]) await rotate({ limit });

    expect(service.getRotationHistory(WALLET).map(({ targetLimit }) => targetLimit)).toEqual([3, 2, 1]);
    expect(service.getRotationHistory(WALLET, 2).map(({ targetLimit }) => targetLimit)).toEqual([3, 2]);
    expect(service.getRotationHistory('wallet-2')).toEqual([]);
  });

  it('forgets the history and the ranking of a wallet when asked', async () => {
    watch('ETHUSDT');
    await rotate();
    getSymbolScores.mockResolvedValue(scoresWithout('ETHUSDT'));

    service.clearHistory(WALLET);

    expect(service.getRotationHistory(WALLET)).toEqual([]);
    expect((await rotate()).kept).toEqual(['ETHUSDT']);
  });

  it('is shared by the whole process', () => {
    expect(getDynamicSymbolRotationService()).toBe(getDynamicSymbolRotationService());
  });
});
