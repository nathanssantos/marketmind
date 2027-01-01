import { readClosedCandles } from '../klines/candle-source';
import { LiveStrategyHub } from './live-strategy-hub';

export { LIVE_STRATEGY } from './constants';

export const liveStrategyHub = new LiveStrategyHub(readClosedCandles);
