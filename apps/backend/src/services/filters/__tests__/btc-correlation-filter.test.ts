import { describe, expect, it } from 'vitest';
import { candlesOf, line } from '../../../__tests__/helpers/candles';
import {
  BTC_CORRELATION_FILTER,
  checkBtcCorrelation,
  getBtcTrendEmaInfo,
  getBtcTrendEmaInfoWithHistory,
  getEma21Direction,
  isBtcPair,
} from '../btc-correlation-filter';

const candles = (closes: number[]) => candlesOf(closes, { interval: '1h' });

const RISE = line({ count: 50, from: 40_000, step: 100 });
const FALL = line({ count: 50, from: 50_000, step: -100 });

const RISING = candles(RISE);
const FALLING = candles(FALL);
const FLAT = candles(line({ count: 50, from: 45_000, step: 0 }));
const DIP_AFTER_A_RISE = candles([...RISE, 44_500]);
const CRASH_AFTER_A_RISE = candles([...RISE, 42_000]);
const JUMP_AFTER_A_FALL = candles([...FALL, 48_000]);
const SLOWING_RISE = candles([...RISE, ...line({ count: 10, from: 44_910, step: 10 })]);
const SLOWING_FALL = candles([...FALL, ...line({ count: 10, from: 45_090, step: -10 })]);
const FEWEST_CANDLES = RISING.slice(0, 30);
const DIP_AFTER_FEW_CANDLES = candles([...RISE.slice(0, 30), 42_500]);
const TOO_FEW_CANDLES = RISING.slice(0, 29);

describe('isBtcPair', () => {
  it.each(['BTCUSDT', 'BTCBUSD', 'BTCUSDC', 'BTCFDUSD', 'BTCUSDT_260327'])('takes %s as bitcoin', (symbol) => {
    expect(isBtcPair(symbol)).toBe(true);
  });

  it.each(['ETHUSDT', 'SOLUSDT', 'BTCETH', 'BTCUSDTX'])('takes %s as another coin', (symbol) => {
    expect(isBtcPair(symbol)).toBe(false);
  });
});

describe('checkBtcCorrelation', () => {
  it.each([
    ['a steady rise', RISING, { correlationScore: 75, btcTrend: 'BULLISH', btcStrength: 'STRONG', btcRsiMomentum: 'NEUTRAL', btcRsi: 100 }],
    ['a steady fall', FALLING, { correlationScore: 25, btcTrend: 'BEARISH', btcStrength: 'STRONG', btcRsiMomentum: 'NEUTRAL', btcRsi: 0 }],
    ['a flat market', FLAT, { correlationScore: 35, btcTrend: 'BEARISH', btcStrength: 'MODERATE', btcRsiMomentum: 'NEUTRAL' }],
    ['a dip after a rise', DIP_AFTER_A_RISE, { correlationScore: 50, btcTrend: 'NEUTRAL', btcStrength: 'WEAK', btcRsiMomentum: 'FALLING' }],
    ['a crash after a rise', CRASH_AFTER_A_RISE, { correlationScore: 0, btcTrend: 'BEARISH', btcStrength: 'STRONG', btcRsiMomentum: 'FALLING' }],
    ['a jump after a fall', JUMP_AFTER_A_FALL, { correlationScore: 100, btcTrend: 'BULLISH', btcStrength: 'STRONG', btcRsiMomentum: 'RISING', btcRsi: expect.closeTo(69.05) }],
    ['a rise that slows down', SLOWING_RISE, { correlationScore: 60, btcTrend: 'BULLISH', btcStrength: 'MODERATE', btcRsiMomentum: 'NEUTRAL' }],
    ['a fall that slows down', SLOWING_FALL, { correlationScore: 40, btcTrend: 'BEARISH', btcStrength: 'MODERATE', btcRsiMomentum: 'NEUTRAL' }],
    ['the fewest candles it reads', FEWEST_CANDLES, { correlationScore: 75, btcTrend: 'BULLISH', btcStrength: 'STRONG', btcMacdHistogram: null }],
    ['a dip before the momentum can be read', DIP_AFTER_FEW_CANDLES, { correlationScore: 65, btcTrend: 'BULLISH', btcStrength: 'MODERATE', btcMacdHistogram: null }],
  ])('scores %s', async (_market, btcKlines, reading) => {
    expect(await checkBtcCorrelation(btcKlines, 'LONG', 'ETHUSDT')).toMatchObject({ ...reading, isAltcoin: true });
  });

  it.each([
    ['LONG', 'bitcoin rises', RISING, true],
    ['LONG', 'bitcoin falls', FALLING, false],
    ['SHORT', 'bitcoin falls', FALLING, true],
    ['SHORT', 'bitcoin rises', RISING, false],
  ] as const)('decides on a %s when %s', async (direction, _market, btcKlines, isAllowed) => {
    expect((await checkBtcCorrelation(btcKlines, direction, 'ETHUSDT')).isAllowed).toBe(isAllowed);
  });

  it('blocks only past the limits', async () => {
    const { LONG_BLOCK_SCORE, SHORT_BLOCK_SCORE } = BTC_CORRELATION_FILTER.ASYMMETRIC_THRESHOLDS;

    expect(await checkBtcCorrelation(FLAT, 'LONG', 'ETHUSDT')).toMatchObject({ correlationScore: LONG_BLOCK_SCORE, isAllowed: true });
    expect(await checkBtcCorrelation(DIP_AFTER_FEW_CANDLES, 'SHORT', 'ETHUSDT')).toMatchObject({ correlationScore: SHORT_BLOCK_SCORE, isAllowed: true });
  });

  it.each([
    ['a blocked LONG', 'LONG', FALLING, 'LONG blocked: BTC bearish (score: 25) - price (45100.00) vs EMA21 (46100.00), RSI neutral'],
    ['a blocked SHORT', 'SHORT', RISING, 'SHORT blocked: BTC bullish (score: 75) - price (44900.00) vs EMA21 (43900.00), RSI neutral'],
    ['an allowed LONG', 'LONG', RISING, 'Trade allowed: BTC bullish (score: 75, strength: strong) aligns with LONG'],
  ] as const)('explains %s', async (_decision, direction, btcKlines, reason) => {
    expect((await checkBtcCorrelation(btcKlines, direction, 'ETHUSDT')).reason).toBe(reason);
  });

  it('allows a trade in bitcoin itself without reading its trend', async () => {
    expect(await checkBtcCorrelation(FALLING, 'LONG', 'BTCUSDT')).toMatchObject({
      isAllowed: true, isAltcoin: false, btcTrend: 'NEUTRAL', btcStrength: 'WEAK', correlationScore: 50, reason: expect.stringContaining('not applicable'),
    });
  });

  it.each([
    ['too few candles', TOO_FEW_CANDLES, 29],
    ['no candles', [], 0],
  ])('blocks a trade with %s', async (_reason, btcKlines, count) => {
    expect(await checkBtcCorrelation(btcKlines, 'LONG', 'ETHUSDT')).toMatchObject({
      isAllowed: false, isAltcoin: true, btcPrice: null, reason: `No data: insufficient BTC klines (${count} < 30)`,
    });
  });
});

describe('getBtcTrendEmaInfo', () => {
  it.each([
    ['above the average by over 3%', JUMP_AFTER_A_FALL, { trend: 'BULLISH', strength: 'STRONG', score: 87, canLong: true, canShort: false }],
    ['above the average by over 1%', RISING, { trend: 'BULLISH', strength: 'MODERATE', score: 73, canLong: true, canShort: false }],
    ['below the average by over 1%', FALLING, { trend: 'BEARISH', strength: 'MODERATE', score: 28, canLong: false, canShort: true }],
    ['below the average by over 3%', CRASH_AFTER_A_RISE, { trend: 'BEARISH', strength: 'STRONG', score: 10, canLong: false, canShort: true }],
    ['on the average', FLAT, { trend: 'BEARISH', strength: 'WEAK', score: 50, canLong: false, canShort: true }],
    ['unknown for lack of candles', TOO_FEW_CANDLES, { trend: 'NEUTRAL', strength: 'WEAK', score: 50, canLong: true, canShort: true, btcPrice: null, btcEma21: null }],
  ])('reads a price %s', async (_distance, btcKlines, info) => {
    expect(await getBtcTrendEmaInfo(btcKlines)).toMatchObject(info);
  });

  it('keeps the score between 0 and 100', async () => {
    const steep = (step: number) => candles(line({ count: 50, from: 60_000, step }));

    expect((await getBtcTrendEmaInfo(steep(1_000))).score).toBe(100);
    expect((await getBtcTrendEmaInfo(steep(-1_000))).score).toBe(0);
  });
});

describe('getBtcTrendEmaInfoWithHistory', () => {
  it('adds the last thirty-one candles and their average to the trend', async () => {
    const { history, ...info } = await getBtcTrendEmaInfoWithHistory(SLOWING_RISE);

    expect(info).toEqual(await getBtcTrendEmaInfo(SLOWING_RISE));
    expect(history).toHaveLength(31);
    expect(history[0]).toEqual({ timestamp: SLOWING_RISE.at(-31)?.openTime, price: 42_900, ema21: expect.closeTo(41_900, 6) });
    expect(history.at(-1)).toEqual({ timestamp: SLOWING_RISE.at(-1)?.openTime, price: 45_000, ema21: info.btcEma21 });
  });

  it('leaves out the candles from before the average exists', async () => {
    const { history } = await getBtcTrendEmaInfoWithHistory(FEWEST_CANDLES);

    expect(history).toHaveLength(10);
    expect(history[0]).toMatchObject({ price: 42_000 });
  });

  it('has no history with too few candles', async () => {
    expect(await getBtcTrendEmaInfoWithHistory(TOO_FEW_CANDLES)).toMatchObject({ trend: 'NEUTRAL', history: [] });
  });
});

describe('getEma21Direction', () => {
  it.each([
    ['above', RISING, { direction: 'BULLISH', price: 44_900, ema21: 43_900 }],
    ['below', FALLING, { direction: 'BEARISH', price: 45_100, ema21: 46_100 }],
  ])('follows a price %s the average', async (_side, klines, { ema21, ...reading }) => {
    expect(await getEma21Direction(klines)).toEqual({ ...reading, ema21: expect.closeTo(ema21, 6) });
  });

  it('is neutral with too few candles', async () => {
    expect(await getEma21Direction(TOO_FEW_CANDLES)).toEqual({ direction: 'NEUTRAL', price: null, ema21: null });
  });
});
