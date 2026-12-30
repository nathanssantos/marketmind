import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '../../constants';
import { getWebSocketService } from '../websocket';

export interface EntryProtectionFailures {
  walletId: string;
  positionId: string;
  symbol: string;
  failures: string[];
}

export const emitEntryProtectionFailures = ({ walletId, positionId, symbol, failures }: EntryProtectionFailures): void => {
  const wsService = getWebSocketService();
  for (const failure of failures) {
    wsService?.emitRiskAlert(walletId, {
      type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
      level: RISK_ALERT_LEVELS.CRITICAL,
      positionId,
      symbol,
      message: failure,
      timestamp: Date.now(),
    });
  }
};
