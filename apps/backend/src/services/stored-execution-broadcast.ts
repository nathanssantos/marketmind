import type { TradeExecution } from '../db/schema';
import { logger, serializeError } from './logger';
import { getWebSocketService } from './websocket';

export const broadcastStoredExecution = (stored: TradeExecution): void => {
  try {
    getWebSocketService()?.emitPositionUpdate(stored.walletId, stored);
  } catch (error) {
    logger.warn({ executionId: stored.id, error: serializeError(error) }, '[ExecutionBroadcast] Stored trade not sent to the screen');
  }
};
