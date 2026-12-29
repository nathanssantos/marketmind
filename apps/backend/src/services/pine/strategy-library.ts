import { STRATEGY_DIRS } from '../../utils/runtime-dirs';
import { CODED_STRATEGIES } from './coded-strategies';
import { PineStrategyLoader } from './PineStrategyLoader';

export const createStrategyLibrary = (): PineStrategyLoader => new PineStrategyLoader(STRATEGY_DIRS, CODED_STRATEGIES);
