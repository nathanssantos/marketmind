import type { Kline } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { getKlineBuyPressure, getKlineClose, getKlineHigh, getKlineLow, getKlineOpen, getKlineQuoteVolume, getKlineTakerBuyBaseVolume, getKlineTrades, getKlineVolume } from '@marketmind/types';

const createKline = (overrides: Partial<Kline> = {}): Kline => ({
  openTime: 1700000000000,
  closeTime: 1700003600000,
  open: '100',
  high: '110',
  low: '95',
  close: '105',
  volume: '1000',
  quoteVolume: '100000',
  trades: 100,
  takerBuyBaseVolume: '600',
  takerBuyQuoteVolume: '60000',
  ...overrides,
});

describe('klineUtils', () => {

  describe('getKlineOpen', () => {
    it('should return open price as number', () => {
      const kline = createKline({ open: '42000.50' });
      expect(getKlineOpen(kline)).toBe(42000.5);
    });
  });

  describe('getKlineHigh', () => {
    it('should return high price as number', () => {
      const kline = createKline({ high: '42500.75' });
      expect(getKlineHigh(kline)).toBe(42500.75);
    });
  });

  describe('getKlineLow', () => {
    it('should return low price as number', () => {
      const kline = createKline({ low: '41500.25' });
      expect(getKlineLow(kline)).toBe(41500.25);
    });
  });

  describe('getKlineClose', () => {
    it('should return close price as number', () => {
      const kline = createKline({ close: '42100.00' });
      expect(getKlineClose(kline)).toBe(42100);
    });
  });

  describe('getKlineVolume', () => {
    it('should return volume as number', () => {
      const kline = createKline({ volume: '1500.5' });
      expect(getKlineVolume(kline)).toBe(1500.5);
    });
  });

  describe('getKlineQuoteVolume', () => {
    it('should return quote volume as number', () => {
      const kline = createKline({ quoteVolume: '100000.50' });
      expect(getKlineQuoteVolume(kline)).toBe(100000.5);
    });
  });

  describe('getKlineTrades', () => {
    it('should return number of trades', () => {
      const kline = createKline({ trades: 150 });
      expect(getKlineTrades(kline)).toBe(150);
    });
  });

  describe('getKlineTakerBuyBaseVolume', () => {
    it('should return taker buy base volume as number', () => {
      const kline = createKline({ takerBuyBaseVolume: '500.25' });
      expect(getKlineTakerBuyBaseVolume(kline)).toBe(500.25);
    });
  });

  describe('getKlineBuyPressure', () => {
    it('should return buy pressure ratio', () => {
      const kline = createKline({ volume: '1000', takerBuyBaseVolume: '600' });
      expect(getKlineBuyPressure(kline)).toBe(0.6);
    });

    it('should return 0.5 when volume is 0', () => {
      const kline = createKline({ volume: '0', takerBuyBaseVolume: '0' });
      expect(getKlineBuyPressure(kline)).toBe(0.5);
    });

    it('should return 1 when all volume is buy', () => {
      const kline = createKline({ volume: '1000', takerBuyBaseVolume: '1000' });
      expect(getKlineBuyPressure(kline)).toBe(1);
    });

    it('should return 0 when no buy volume', () => {
      const kline = createKline({ volume: '1000', takerBuyBaseVolume: '0' });
      expect(getKlineBuyPressure(kline)).toBe(0);
    });
  });
});
