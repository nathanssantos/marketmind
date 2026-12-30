import { readClosedCandles } from '../candle-source';
import { LiveStrategyHub } from './live-strategy-hub';

export { LIVE_STRATEGY } from './constants';
export { LiveStrategyHub } from './live-strategy-hub';

export const liveStrategyHub = new LiveStrategyHub(readClosedCandles);
