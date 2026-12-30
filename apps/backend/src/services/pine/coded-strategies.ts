import {
  STRATEGY_SIGNAL_DEFINITIONS,
  STRATEGY_SIGNAL_INTERVAL,
  signalLevelsAtClose,
  type NativeStrategyId,
} from '@marketmind/trading-core';
import { toSignalCandle } from './pine-klines';
import type { PineStrategy, StrategyPlots } from './types';

const NAMES: Record<NativeStrategyId, string> = {
  'strong-candle-breakout': 'Strong candle + breakout',
  'three-candle-momentum': 'Three candles in a row',
};
const DESCRIPTIONS: Record<NativeStrategyId, string> = {
  'strong-candle-breakout': 'A strong candle that also breaks the high or low of the last 20 candles',
  'three-candle-momentum': 'Three strong candles in the same direction, with a target of twice the risk',
};
const CONFIDENCE = 70;
const NO_SIGNAL: StrategyPlots = { signal: 0, stopLoss: null, takeProfit: null, confidence: null, exitSignal: null };

export const CODED_STRATEGIES: readonly PineStrategy[] = STRATEGY_SIGNAL_DEFINITIONS.map((definition) => ({
  metadata: {
    id: definition.id,
    name: NAMES[definition.id],
    version: '1.0.0',
    description: DESCRIPTIONS[definition.id],
    author: 'MarketMind',
    tags: ['breakout', 'momentum'],
    status: 'active',
    enabled: true,
    parameters: {},
    filters: { strategyType: 'TREND_FOLLOWING', momentumType: 'BREAKOUT', volumeType: 'BREAKOUT' },
    requiresTimeframes: [],
    testedTimeframes: [STRATEGY_SIGNAL_INTERVAL],
  },
  source: '',
  filePath: '',
  plotsOf: (klines) => {
    const plots = klines.map(() => NO_SIGNAL);
    for (const { index, direction, stopLoss, takeProfit } of signalLevelsAtClose(definition, klines.map(toSignalCandle)))
      {plots[index] = { signal: direction === 'LONG' ? 1 : -1, stopLoss, takeProfit, confidence: CONFIDENCE, exitSignal: null };}
    return plots;
  },
}));
