import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HELD_CANDLES_REPAIR_MIN_INTERVAL_MS } from '../../constants';
import { getKlineStreamService } from '../../services/exchange-stream-factory';
import { prefetchKlines } from '../../services/klines/kline-prefetch';
import { logger } from '../../logging/logger';
import { TrailingStopKlineHolds } from '../../services/trailing-stop/trailing-stop-kline-holds';
import { TRAILING_STOP_KLINES_READ, type TrailingKlineStream } from '../../services/trailing-stop/trailing-stop-klines';
import { storedCandleChecksStarted } from '../helpers/stored-candle-checks';

const { binanceStream, interactiveBrokersStream, forceCheckSymbol } = vi.hoisted(() => ({
  forceCheckSymbol: vi.fn(),
  binanceStream: { subscribe: vi.fn(), unsubscribe: vi.fn(), hasSubscription: vi.fn(() => true) },
  interactiveBrokersStream: { subscribe: vi.fn(), unsubscribe: vi.fn(), hasSubscription: vi.fn(() => true) },
}));

vi.mock('../../services/exchange-stream-factory', () => ({
  getKlineStreamService: vi.fn(async (exchange: string) =>
    exchange === 'INTERACTIVE_BROKERS' ? interactiveBrokersStream : binanceStream,
  ),
}));

vi.mock('../../services/kline-maintenance', () => ({
  getKlineMaintenance: () => ({ forceCheckSymbol }),
}));

vi.mock('../../services/klines/kline-prefetch', () => ({
  prefetchKlines: vi.fn().mockResolvedValue({ success: true, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: true }),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
}));

const BTC_30M: TrailingKlineStream = { exchange: 'BINANCE', marketType: 'FUTURES', symbol: 'BTCUSDT', interval: '30m' };
const ETH_1H: TrailingKlineStream = { exchange: 'BINANCE', marketType: 'FUTURES', symbol: 'ETHUSDT', interval: '1h' };
const BTC_30M_SPOT: TrailingKlineStream = { ...BTC_30M, marketType: 'SPOT' };
const AAPL_30M: TrailingKlineStream = { exchange: 'INTERACTIVE_BROKERS', marketType: 'SPOT', symbol: 'AAPL', interval: '30m' };

describe('kline holds of the trailing stops', () => {
  let holds: TrailingStopKlineHolds;

  beforeEach(() => {
    vi.clearAllMocks();
    forceCheckSymbol.mockResolvedValue({ gapsFilled: 0, corruptedFixed: 0 });
    binanceStream.subscribe.mockReset();
    binanceStream.unsubscribe.mockReset();
    vi.mocked(prefetchKlines).mockResolvedValue({ success: true, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: true });
    holds = new TrailingStopKlineHolds();
  });

  it('holds once each stream that the trailing stops read', async () => {
    await holds.reconcile([BTC_30M, { ...BTC_30M }, ETH_1H]);

    expect(binanceStream.subscribe.mock.calls).toEqual([
      ['BTCUSDT', '30m'],
      ['ETHUSDT', '1h'],
    ]);
  });

  it('holds the spot and the futures stream of one symbol and interval separately', async () => {
    await holds.reconcile([BTC_30M, BTC_30M_SPOT]);

    expect(vi.mocked(getKlineStreamService).mock.calls).toEqual([
      ['BINANCE', 'FUTURES'],
      ['BINANCE', 'SPOT'],
    ]);
    expect(binanceStream.subscribe).toHaveBeenCalledTimes(2);
  });

  it('keeps a hold across passes without subscribing again', async () => {
    await holds.reconcile([BTC_30M]);
    await holds.reconcile([BTC_30M]);

    expect(binanceStream.subscribe).toHaveBeenCalledTimes(1);
    expect(binanceStream.unsubscribe).not.toHaveBeenCalled();
  });

  it('takes a lost Interactive Brokers hold again', async () => {
    await holds.reconcile([AAPL_30M]);
    interactiveBrokersStream.hasSubscription.mockReturnValueOnce(false);

    await holds.reconcile([AAPL_30M]);

    expect(interactiveBrokersStream.subscribe.mock.calls).toEqual([['AAPL', '30m'], ['AAPL', '30m']]);
  });

  it('still holds the other streams when a held one cannot be checked', async () => {
    await holds.reconcile([AAPL_30M]);
    interactiveBrokersStream.hasSubscription.mockImplementationOnce(() => { throw new Error('gateway gone'); });

    await holds.reconcile([AAPL_30M, BTC_30M]);

    expect(interactiveBrokersStream.subscribe).toHaveBeenCalledTimes(1);
    expect(binanceStream.subscribe).toHaveBeenCalledTimes(1);
  });

  it('releases a hold once no trailing stop reads the stream', async () => {
    await holds.reconcile([BTC_30M, ETH_1H]);

    await holds.reconcile([ETH_1H]);

    expect(binanceStream.unsubscribe.mock.calls).toEqual([['BTCUSDT', '30m']]);
  });

  it('does not wait for the check of the stored candles', async () => {
    forceCheckSymbol.mockReturnValue(new Promise(() => {}));

    await holds.reconcile([BTC_30M]);
    await storedCandleChecksStarted();
    await holds.reconcile([BTC_30M, ETH_1H]);

    expect(binanceStream.subscribe).toHaveBeenCalledTimes(2);
    await storedCandleChecksStarted();
    expect(forceCheckSymbol.mock.calls).toEqual([
      ['BTCUSDT', '30m', 'FUTURES'],
      ['ETHUSDT', '1h', 'FUTURES'],
    ]);
  });

  it('checks the stored candles of a flapping hold at most once per minimum interval', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 0 });
    const loseAndRetake = async (): Promise<void> => {
      binanceStream.hasSubscription.mockReturnValueOnce(false);
      await holds.reconcile([BTC_30M]);
    };
    await holds.reconcile([BTC_30M]);
    await loseAndRetake();
    vi.setSystemTime(HELD_CANDLES_REPAIR_MIN_INTERVAL_MS - 1);
    await loseAndRetake();
    await storedCandleChecksStarted();
    expect(forceCheckSymbol).toHaveBeenCalledTimes(1);

    vi.setSystemTime(HELD_CANDLES_REPAIR_MIN_INTERVAL_MS);
    await loseAndRetake();
    vi.useRealTimers();

    expect(binanceStream.subscribe).toHaveBeenCalledTimes(4);
    await storedCandleChecksStarted();
    expect(forceCheckSymbol).toHaveBeenCalledTimes(2);
  });

  it('logs a check of the stored candles that failed and keeps the hold', async () => {
    forceCheckSymbol.mockRejectedValueOnce(new Error('database gone'));

    await holds.reconcile([BTC_30M]);
    await vi.waitFor(() => expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'BTCUSDT', error: 'database gone' }), expect.any(String)));
    await holds.reconcile([BTC_30M]);

    expect(binanceStream.subscribe).toHaveBeenCalledTimes(1);
  });

  it('never checks Interactive Brokers candles against Binance', async () => {
    await holds.reconcile([AAPL_30M]);

    await storedCandleChecksStarted();
    expect(forceCheckSymbol).not.toHaveBeenCalled();
  });

  it('releases a hold only once', async () => {
    await holds.reconcile([BTC_30M]);

    await holds.reconcile([]);
    await holds.reconcile([]);

    expect(binanceStream.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('fills the candles of a Binance stream after taking its hold', async () => {
    await holds.reconcile([BTC_30M]);

    expect(prefetchKlines).toHaveBeenCalledTimes(1);
    expect(prefetchKlines).toHaveBeenCalledWith({
      symbol: 'BTCUSDT',
      interval: '30m',
      marketType: 'FUTURES',
      targetCount: TRAILING_STOP_KLINES_READ,
      silent: true,
    });
    expect(binanceStream.subscribe.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(prefetchKlines).mock.invocationCallOrder[0]!,
    );
  });

  it('holds an Interactive Brokers stream without asking Binance for its candles', async () => {
    await holds.reconcile([AAPL_30M]);

    expect(interactiveBrokersStream.subscribe.mock.calls).toEqual([['AAPL', '30m']]);
    expect(prefetchKlines).not.toHaveBeenCalled();
  });

  it('tries again on the next pass a hold that failed, and still holds the others', async () => {
    binanceStream.subscribe.mockRejectedValueOnce(new Error('stream unavailable'));

    await holds.reconcile([BTC_30M, ETH_1H]);
    await holds.reconcile([BTC_30M, ETH_1H]);

    expect(binanceStream.subscribe.mock.calls).toEqual([
      ['BTCUSDT', '30m'],
      ['ETHUSDT', '1h'],
      ['BTCUSDT', '30m'],
    ]);
  });

  it('keeps the hold when filling its candles fails', async () => {
    vi.mocked(prefetchKlines).mockRejectedValueOnce(new Error('exchange unreachable'));

    await holds.reconcile([BTC_30M]);
    await holds.reconcile([BTC_30M]);

    expect(binanceStream.subscribe).toHaveBeenCalledTimes(1);
  });

  it('releases the other streams when one release fails, and does not release it twice', async () => {
    await holds.reconcile([BTC_30M, ETH_1H]);
    binanceStream.unsubscribe.mockImplementationOnce(() => {
      throw new Error('stream unavailable');
    });

    await holds.reconcile([]);
    await holds.reconcile([]);

    expect(binanceStream.unsubscribe.mock.calls).toEqual([
      ['BTCUSDT', '30m'],
      ['ETHUSDT', '1h'],
    ]);
  });
});
