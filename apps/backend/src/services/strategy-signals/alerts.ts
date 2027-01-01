import { STRATEGY_SIGNAL_DEFINITIONS, STRATEGY_SIGNAL_INTERVAL, type StrategySignal } from '@marketmind/trading-core';
import { INTERVAL_MS, type SetupDetectedPayload } from '@marketmind/types';
import { db } from '../../db';
import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import { STRATEGY_SIGNALS_CONFIG } from './constants';
import { getStrategySignals } from './signals';

const ALERT_STRATEGY_IDS = STRATEGY_SIGNAL_DEFINITIONS.map(({ id }) => id);

const delivered = new Map<string, number>();
let timer: NodeJS.Timeout | null = null;
let running = false;

const toPayload = (symbol: string, signal: StrategySignal): SetupDetectedPayload => ({
  symbol,
  interval: STRATEGY_SIGNAL_INTERVAL,
  setup: {
    id: signal.id,
    setupType: signal.strategyId,
    direction: signal.direction,
    entryPrice: signal.entryPrice,
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
    detectedAt: new Date(signal.entryTime),
  },
});

const forgetOldDeliveries = (now: number): void => {
  for (const [key, entryTime] of delivered) {
    if (entryTime < now - INTERVAL_MS[STRATEGY_SIGNAL_INTERVAL]) delivered.delete(key);
  }
};

const alertSymbol = async (symbol: string, userIds: string[], now: number): Promise<void> => {
  const { signals, formingOpenTime } = await getStrategySignals(
    {
      symbol,
      interval: STRATEGY_SIGNAL_INTERVAL,
      marketType: STRATEGY_SIGNALS_CONFIG.ALERT_MARKET_TYPE,
      strategyIds: ALERT_STRATEGY_IDS,
    },
    now,
  );
  const fresh = signals.filter((signal) => signal.entryTime === formingOpenTime && signal.exitReason === null);
  const websocket = getWebSocketService();
  if (!websocket) return;

  for (const signal of fresh) {
    for (const userId of userIds) {
      const key = `${userId}:${symbol}:${signal.id}`;
      if (delivered.has(key) || !websocket.hasUserConnected(userId)) continue;
      websocket.emitSetupDetected(userId, toPayload(symbol, signal));
      delivered.set(key, signal.entryTime);
      logger.info({ symbol, strategy: signal.strategyId, direction: signal.direction }, '[StrategySignals] Signal alert sent');
    }
  }
};

export const checkStrategySignalAlerts = async (now = Date.now()): Promise<void> => {
  if (running) return;
  running = true;
  try {
    forgetOldDeliveries(now);
    const accounts = await db.query.users.findMany({ columns: { id: true } });
    const userIds = accounts.map(({ id }) => id);
    for (const symbol of STRATEGY_SIGNALS_CONFIG.ALERT_SYMBOLS) {
      try {
        await alertSymbol(symbol, userIds, now);
      } catch (error) {
        logger.warn({ symbol, error: serializeError(error) }, '[StrategySignals] Could not check signals, trying again shortly');
      }
    }
  } finally {
    running = false;
  }
};

export const startStrategySignalAlerts = (): void => {
  if (timer) return;
  timer = setInterval(() => {
    checkStrategySignalAlerts().catch((error: unknown) => {
      logger.warn({ error: serializeError(error) }, '[StrategySignals] Alert check failed');
    });
  }, STRATEGY_SIGNALS_CONFIG.ALERT_CHECK_INTERVAL_MS);
};

export const stopStrategySignalAlerts = (): void => {
  if (timer) clearInterval(timer);
  timer = null;
  delivered.clear();
};
