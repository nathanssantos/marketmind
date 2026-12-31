import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';
import { trailingStopService } from './trailing-stop-service';
import { type TrailingStopUpdate } from './trailing-stop-config';
import { trailingStopKlineHolds } from './trailing-stop-kline-holds';

export const runTrailingStopPass = async (): Promise<TrailingStopUpdate[]> => {
  try {
    await trailingStopKlineHolds.reconcile(await trailingStopService.klineStreamsRead());
  } catch (error) {
    logger.error({ error: serializeError(error) }, 'Could not hold the kline streams the trailing stops read');
  }
  return trailingStopService.updateTrailingStops();
};
