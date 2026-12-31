import type { TradeExecution } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { getWebSocketService } from '../websocket';

type ScreenSocket = NonNullable<ReturnType<typeof getWebSocketService>>;

export const tellTheScreen = (walletId: string, emit: (socket: ScreenSocket) => void): void => {
  try {
    const socket = getWebSocketService();
    if (socket) emit(socket);
  } catch (error) {
    logger.warn({ walletId, error: serializeError(error) }, '[StoredExecutionBroadcast] A stored change was not sent to the screen');
  }
};

export const broadcastStoredExecution = (stored: TradeExecution): void =>
  tellTheScreen(stored.walletId, (socket) => socket.emitPositionUpdate(stored.walletId, stored));
