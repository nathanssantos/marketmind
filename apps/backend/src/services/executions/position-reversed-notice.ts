import type { AppNotificationPayload, PositionSide } from '@marketmind/types';
import type { TradeExecution } from '../../db/schema';
import { tellTheScreen } from './stored-execution-broadcast';

interface PositionReversal {
  walletId: string;
  symbol: string;
  newSide: PositionSide;
  closedEntries: readonly Pick<TradeExecution, 'stopLoss' | 'takeProfit'>[];
}

const buildPositionReversedNotification = (symbol: string, side: PositionSide): AppNotificationPayload => ({
  type: 'info',
  title: 'Position reversed',
  message: `${symbol}: the position is now ${side}. The stop loss and take profit of the previous position were cancelled.`,
  translation: { key: 'positionReversed', params: { symbol, side } },
});

export const announceCancelledLevelsOfReversal = ({ walletId, symbol, newSide, closedEntries }: PositionReversal): void => {
  if (!closedEntries.some(({ stopLoss, takeProfit }) => stopLoss ?? takeProfit)) return;
  tellTheScreen(walletId, (socket) => socket.emitNotification(walletId, buildPositionReversedNotification(symbol, newSide)));
};
