import type { Kline } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import type { StrategyPlots } from '../../pine/strategy-plots';
import type { PineStrategy } from '../../pine/types';
import { detectSetups } from '../detectSetups';

const candle = { openTime: 0, closeTime: 59_999, open: '100', high: '101', low: '99', close: '100', volume: '1' } as Kline;
const BUY: StrategyPlots = { signal: 1, stopLoss: 95, takeProfit: 120, confidence: 80, exitSignal: null };
const strategy = (id: string) => ({ source: '', filePath: '', metadata: { id, name: id, requiresTimeframes: [] } }) as unknown as PineStrategy;

describe('detectSetups', () => {
  it('keeps looking with the other strategies when one of them fails', async () => {
    const results = await detectSetups({
      klines: [candle],
      strategies: [strategy('broken'), strategy('working')],
      config: { minConfidence: 50, minRiskReward: 1 },
      evaluateLastCandle: async ({ metadata }) => {
        if (metadata.id === 'broken') throw new Error('no such function');
        return BUY;
      },
    });

    expect(results).toMatchObject([
      { strategyId: 'broken', setup: null, rejection: { details: { error: 'no such function' } } },
      { strategyId: 'working', setup: { direction: 'LONG' } },
    ]);
  });
});
