import type { NoticeTranslation } from '@marketmind/types';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '../../constants';
import type { TradeExecution } from '../../db/schema';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { tellTheScreen } from '../executions/stored-execution-broadcast';
import { FIELDS, isSameLevel, type ProtectionLevels } from './spot-protection-levels';

const tradesAnnouncedWithoutProtection = new Set<string>();

interface MissingProtection {
  trade: TradeExecution;
  message: string;
  translation: NoticeTranslation;
}

const alertOf = ({ trade: { id, walletId, symbol, side }, message, translation }: MissingProtection): void =>
  tellTheScreen(walletId, (socket) => socket.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.ORDER_REJECTED,
    level: RISK_ALERT_LEVELS.CRITICAL,
    positionId: id,
    symbol,
    message,
    translation,
    data: { side },
    timestamp: Date.now(),
  }));

const NAME_OF_LEG = { stopLoss: 'stop loss', takeProfit: 'take profit' } as const;

const REFUSED_KEY = { stopLoss: 'stopRejected', takeProfit: 'targetRejected' } as const;

const NOT_PLACED_YET_KEY = { stopLoss: 'stopResizeFailed', takeProfit: 'targetResizeFailed' } as const;

const NOT_CONFIRMED_KEY = { stopLoss: 'stopNotConfirmed', takeProfit: 'targetNotConfirmed' } as const;

const NOT_MOVED_KEY = { stopLoss: 'stopNotMoved', takeProfit: 'targetNotMoved' } as const;

export const announceRefusedProtection = (trade: TradeExecution, field: ProtectionOrderField, reason: string): void => {
  const { symbol, side } = trade;
  alertOf({
    trade,
    message: `${symbol} ${side}: the exchange refused the ${NAME_OF_LEG[field]} order. The position no longer has it. Set it again. Reason: ${reason}`,
    translation: { key: REFUSED_KEY[field], params: { symbol, side, reason } },
  });
};

export const announceProtectionNotPlacedYet = (trade: TradeExecution, field: ProtectionOrderField, reason: string): void => {
  if (tradesAnnouncedWithoutProtection.has(trade.id)) return;
  tradesAnnouncedWithoutProtection.add(trade.id);
  const { symbol, quantity } = trade;
  alertOf({
    trade,
    message: `${symbol}: the ${NAME_OF_LEG[field]} could not be resized to the ${quantity} position. The app will try again. Reason: ${reason}`,
    translation: { key: NOT_PLACED_YET_KEY[field], params: { symbol, quantity, reason } },
  });
};

export const announceProtectionNotConfirmed = (trade: TradeExecution, field: ProtectionOrderField): void => {
  if (tradesAnnouncedWithoutProtection.has(trade.id)) return;
  tradesAnnouncedWithoutProtection.add(trade.id);
  const { symbol } = trade;
  alertOf({
    trade,
    message: `${symbol}: the exchange has not confirmed the ${NAME_OF_LEG[field]} yet. The position may be without it. The app checks again in a few seconds.`,
    translation: { key: NOT_CONFIRMED_KEY[field], params: { symbol } },
  });
};

export const announceNewLevelsRefused = (trade: TradeExecution, refused: ProtectionLevels, kept: ProtectionLevels, reason: string): void => {
  for (const field of FIELDS) {
    const to = refused[field];
    const from = kept[field];
    if (to === null || isSameLevel(to, from)) continue;
    if (from === null) {
      announceRefusedProtection(trade, field, reason);
      continue;
    }
    const params = { symbol: trade.symbol, to: String(Number(to)), from: String(Number(from)), reason };
    alertOf({
      trade,
      message: `${params.symbol}: the ${NAME_OF_LEG[field]} was not moved to ${params.to} and stays at ${params.from}. Reason: ${reason}`,
      translation: { key: NOT_MOVED_KEY[field], params },
    });
  }
};

export const forgetMissingProtection = (tradeId: string): void => {
  tradesAnnouncedWithoutProtection.delete(tradeId);
};
