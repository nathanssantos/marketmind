import { calculateLeverageAdjustedScaleFactor } from './dynamic-pyramid-evaluator';
import { calculateBaseSize, countEntries, type ExecutionLike, type PyramidConfig } from './pyramid-calculations';

type PyramidSizeConfig = Pick<PyramidConfig, 'mode' | 'scaleFactor' | 'leverage' | 'leverageAware'>;

export const pyramidScaleFactor = ({ mode, scaleFactor, leverage, leverageAware }: PyramidSizeConfig): number =>
  mode === 'static' ? scaleFactor : calculateLeverageAdjustedScaleFactor(scaleFactor, leverage, leverageAware);

export const pyramidEntrySize = (openExecutions: ExecutionLike[], config: PyramidSizeConfig): number =>
  calculateBaseSize(openExecutions) * Math.pow(pyramidScaleFactor(config), countEntries(openExecutions));
