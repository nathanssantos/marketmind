import { AUTO_TRADING_LIQUIDATION } from '../../constants';
import type { TradeExecution } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { getBinanceFuturesDataService } from '../binance/binance-futures-data';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import type { LiquidationAlertLevel, LiquidationRiskCheck, LiquidationRiskLevel } from './types';
import { LIQUIDATION_THRESHOLDS } from './types';

const lastLiquidationAlerts = new Map<string, { level: LiquidationRiskLevel; timestamp: number }>();
const LIQUIDATION_ALERT_COOLDOWN_MS = AUTO_TRADING_LIQUIDATION.ALERT_COOLDOWN_MS;
const MAX_LIQUIDATION_ALERTS = AUTO_TRADING_LIQUIDATION.MAX_ALERTS_IN_MEMORY;

const cleanupOldLiquidationAlerts = (): void => {
  const now = Date.now();
  for (const [key, value] of lastLiquidationAlerts) {
    if (now - value.timestamp > LIQUIDATION_ALERT_COOLDOWN_MS * 2) {
      lastLiquidationAlerts.delete(key);
    }
  }
  if (lastLiquidationAlerts.size > MAX_LIQUIDATION_ALERTS) {
    const entries = Array.from(lastLiquidationAlerts.entries());
    entries.sort((a, b) => a[1].timestamp - b[1].timestamp);
    const toRemove = entries.slice(0, entries.length - MAX_LIQUIDATION_ALERTS);
    for (const [key] of toRemove) {
      lastLiquidationAlerts.delete(key);
    }
  }
};

const emitLiquidationAlert = (walletId: string, risk: LiquidationRiskCheck, riskLevel: LiquidationAlertLevel): void => {
  const alertKey = `${risk.executionId}-${riskLevel}`;
  const lastAlert = lastLiquidationAlerts.get(alertKey);
  const now = Date.now();

  if (lastAlert && (now - lastAlert.timestamp) < LIQUIDATION_ALERT_COOLDOWN_MS) return;

  cleanupOldLiquidationAlerts();
  lastLiquidationAlerts.set(alertKey, { level: riskLevel, timestamp: now });

  const wsService = getWebSocketService();
  if (!wsService) return;

  const distancePercentFormatted = (risk.distancePercent * 100).toFixed(2);
  const message = `! ${riskLevel.toUpperCase()}: ${risk.symbol} ${risk.side} position ${distancePercentFormatted}% from liquidation${riskLevel === 'critical' ? '!' : ''}`;

  wsService.emitLiquidationWarning(walletId, {
    symbol: risk.symbol,
    side: risk.side,
    markPrice: risk.markPrice,
    liquidationPrice: risk.liquidationPrice,
    distancePercent: risk.distancePercent,
    riskLevel,
  });

  wsService.emitRiskAlert(walletId, {
    type: 'LIQUIDATION_RISK',
    level: riskLevel,
    positionId: risk.executionId,
    symbol: risk.symbol,
    message,
    data: {
      side: risk.side,
      markPrice: risk.markPrice,
      liquidationPrice: risk.liquidationPrice,
      distancePercent: risk.distancePercent,
    },
    timestamp: now,
  });

  logger.warn({
    executionId: risk.executionId,
    symbol: risk.symbol,
    side: risk.side,
    markPrice: risk.markPrice,
    liquidationPrice: risk.liquidationPrice,
    distancePercent: distancePercentFormatted,
    riskLevel,
  }, `[LIQUIDATION RISK] ${riskLevel.toUpperCase()} - Position approaching liquidation`);
};

const riskLevelAt = (distancePercent: number): LiquidationRiskLevel => {
  if (distancePercent <= LIQUIDATION_THRESHOLDS.CRITICAL) return 'critical';
  if (distancePercent <= LIQUIDATION_THRESHOLDS.DANGER) return 'danger';
  return distancePercent <= LIQUIDATION_THRESHOLDS.WARNING ? 'warning' : 'safe';
};

const riskOf = ({ id: executionId, symbol, side, liquidationPrice: storedPrice }: TradeExecution, markPrice: number): LiquidationRiskCheck | null => {
  if (!storedPrice) return null;

  const liquidationPrice = parseFloat(storedPrice);
  if (liquidationPrice <= 0) return null;

  const distance = side === 'LONG' ? markPrice - liquidationPrice : liquidationPrice - markPrice;
  const distancePercent = distance / markPrice;
  return { executionId, symbol, side, markPrice, liquidationPrice, distancePercent, riskLevel: riskLevelAt(distancePercent) };
};

const checkRisksAtMarkPrice = (executions: TradeExecution[], markPrice: number): LiquidationRiskCheck[] => {
  const risks: LiquidationRiskCheck[] = [];
  for (const execution of executions) {
    const risk = riskOf(execution, markPrice);
    if (!risk) continue;

    risks.push(risk);
    if (risk.riskLevel !== 'safe') emitLiquidationAlert(execution.walletId, risk, risk.riskLevel);
  }
  return risks;
};

export const checkLiquidationRisk = async (futuresExecutions: TradeExecution[]): Promise<LiquidationRiskCheck[]> => {
  const results: LiquidationRiskCheck[] = [];
  const executionsBySymbol = new Map<string, TradeExecution[]>();
  for (const e of futuresExecutions) {
    const arr = executionsBySymbol.get(e.symbol);
    if (arr) arr.push(e);
    else executionsBySymbol.set(e.symbol, [e]);
  }

  for (const [symbol, executionsForSymbol] of executionsBySymbol) {
    try {
      const markPriceData = await getBinanceFuturesDataService().getMarkPrice(symbol);
      if (!markPriceData) continue;

      results.push(...checkRisksAtMarkPrice(executionsForSymbol, markPriceData.markPrice));
    } catch (error) {
      logger.error({
        symbol,
        error: serializeError(error),
      }, 'Error checking liquidation risk for symbol');
    }
  }

  return results;
};
