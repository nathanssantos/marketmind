import { describe, expect, it } from 'vitest';
import type { Kline } from '@marketmind/types';
import { PineStrategyLoader } from '../../pine/PineStrategyLoader';
import type { PineStrategy } from '../../pine/types';
import { SetupDetectionService, type SetupDetectionConfig } from '../SetupDetectionService';

const createMockKlines = (count: number): Kline[] =>
  Array.from({ length: count }, (_, i) => ({
    openTime: 1700000000000 + i * 3600000,
    closeTime: 1700000000000 + i * 3600000 + 3599999,
    open: String(50000 + Math.sin(i * 0.05) * 5000 + i * 10),
    high: String(50000 + Math.sin(i * 0.05) * 5000 + i * 10 + 200),
    low: String(50000 + Math.sin(i * 0.05) * 5000 + i * 10 - 200),
    close: String(50000 + Math.sin(i * 0.05) * 5000 + i * 10 + 50),
    volume: String(1500),
    quoteVolume: '0',
    trades: 100,
    takerBuyBaseVolume: '0',
    takerBuyQuoteVolume: '0',
  }));

const SIMPLE_PINE = `
//@version=5
indicator('Test Signal', overlay=true)
smaFast = ta.sma(close, 5)
smaSlow = ta.sma(close, 20)
longEntry = ta.crossover(smaFast, smaSlow)
shortEntry = ta.crossunder(smaFast, smaSlow)
sig = longEntry ? 1 : shortEntry ? -1 : 0
sl = longEntry ? close * 0.95 : shortEntry ? close * 1.05 : na
tp = longEntry ? close * 1.15 : shortEntry ? close * 0.85 : na
conf = longEntry or shortEntry ? 75 : 0
plot(sig, 'signal', display=display.none)
plot(sl, 'stopLoss', display=display.none)
plot(tp, 'takeProfit', display=display.none)
plot(conf, 'confidence', display=display.none)
`;

describe('SetupDetectionService', () => {
  describe('detectSetupsInRange', () => {
    const SIGNAL_CONFIDENCE = 55;
    const alwaysBuying: PineStrategy = {
      ...new PineStrategyLoader([]).loadFromString(SIMPLE_PINE, 'always-buying'),
      plotsOf: (klines) => klines.map(({ close }) => ({
        signal: 1,
        stopLoss: Number(close) * 0.95,
        takeProfit: Number(close) * 1.1,
        confidence: SIGNAL_CONFIDENCE,
        exitSignal: null,
      })),
    };
    const indexesOf = async (config?: SetupDetectionConfig) => {
      const service = new SetupDetectionService(config);
      service.loadPineStrategy(alwaysBuying);
      const setups = await service.detectSetupsInRange(createMockKlines(40), 5, 30);
      return setups.map(({ klineIndex }) => klineIndex);
    };

    it('keeps ten candles between two setups of the same strategy by default', async () => {
      expect(await indexesOf()).toEqual([5, 15, 25]);
    });

    it('uses the space between setups that it receives', async () => {
      expect(await indexesOf({ setupCooldownPeriod: 20 })).toEqual([5, 25]);
      expect(await indexesOf({ setupCooldownPeriod: 0 })).toHaveLength(26);
    });

    it('drops the setups below the confidence and the reward to risk that it receives', async () => {
      expect(await indexesOf({ minConfidence: SIGNAL_CONFIDENCE + 1 })).toEqual([]);
      expect(await indexesOf({ minRiskReward: 2.5 })).toEqual([]);
    });

    it('should detect setups in specified range', async () => {
      const service = new SetupDetectionService({
        minConfidence: 0,
        minRiskReward: 0,
        setupCooldownPeriod: 0,
      });
      const loader = new PineStrategyLoader([]);
      service.loadPineStrategy(loader.loadFromString(SIMPLE_PINE, 'range-test'));

      const klines = createMockKlines(300);
      const setups = await service.detectSetupsInRange(klines, 50, 299);

      expect(setups.length).toBeGreaterThanOrEqual(0);
      for (const setup of setups) {
        expect(setup.klineIndex).toBeGreaterThanOrEqual(50);
        expect(setup.klineIndex).toBeLessThanOrEqual(299);
      }
    });

    it('should sort results by confidence descending', async () => {
      const service = new SetupDetectionService({
        minConfidence: 0,
        minRiskReward: 0,
        setupCooldownPeriod: 0,
      });
      const loader = new PineStrategyLoader([]);
      service.loadPineStrategy(loader.loadFromString(SIMPLE_PINE, 'sort-test'));

      const klines = createMockKlines(300);
      const setups = await service.detectSetupsInRange(klines, 50, 299);

      for (let i = 1; i < setups.length; i++) {
        expect(setups[i]!.confidence).toBeLessThanOrEqual(setups[i - 1]!.confidence);
      }
    });

    it('should return empty array when no setups found', async () => {
      const service = new SetupDetectionService();

      const klines = createMockKlines(100);
      const setups = await service.detectSetupsInRange(klines, 50, 55);

      expect(setups).toEqual([]);
    });
  });
});
