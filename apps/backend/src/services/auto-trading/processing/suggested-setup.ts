import type { FibonacciProjectionData, TradingSetup } from '@marketmind/types';
import type { SignalSuggestion } from '../../../db/schema';

const numberOrUndefined = (value: string | null): number | undefined => (value === null ? undefined : parseFloat(value));

export const setupOfSuggestion = (suggestion: SignalSuggestion): TradingSetup => ({
  id: suggestion.id,
  type: suggestion.setupType,
  direction: suggestion.side,
  openTime: suggestion.triggerKlineOpenTime ?? suggestion.createdAt.getTime(),
  entryPrice: parseFloat(suggestion.entryPrice),
  stopLoss: numberOrUndefined(suggestion.stopLoss),
  takeProfit: numberOrUndefined(suggestion.takeProfit),
  riskRewardRatio: numberOrUndefined(suggestion.riskRewardRatio) ?? 0,
  confidence: suggestion.confidence ?? 0,
  volumeConfirmation: false,
  indicatorConfluence: 0,
  klineIndex: 0,
  setupData: { source: 'suggestion' },
  visible: true,
  source: 'algorithm',
  fibonacciProjection: suggestion.fibonacciProjection ? JSON.parse(suggestion.fibonacciProjection) as FibonacciProjectionData : undefined,
});
