import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { formatPriceForBinance } from '../../utils/formatters';
import { BinanceIpBannedError } from '../binance/binance-api-cache';
import { updateStopLossOrder, type ProtectionOrderResult } from '../protection/protection-orders';
import { placedLegOf } from '../user-stream/placed-protection-leg';
import { linkPlacedLegs } from '../user-stream/protection-link-write';
import { getWebSocketService } from '../websocket';
import { getMinNotionalFilterService } from './min-notional-filter';
import { parseNumeric, type StaleTradeCheck } from './opportunity-cost-types';
import type { TradesLeftAloneLog } from './trades-left-alone-log';

const roundToExchangeTick = async (symbol: string, price: number): Promise<number> => {
  const futuresFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
  return parseFloat(formatPriceForBinance(price, futuresFilters.get(symbol)?.tickSize.toString()));
};

export class ExchangeStopTightener {
  private readonly executionsAlertedForRefusedStop = new Set<string>();

  constructor(private readonly tradesLeftAlone: TradesLeftAloneLog) {}

  async tighten(checked: TradeExecution, wallet: Wallet, check: StaleTradeCheck): Promise<void> {
    const [execution] = await db
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.id, checked.id), eq(tradeExecutions.status, 'open')))
      .limit(1);
    if (!execution) return;
    if (execution.stopLoss !== checked.stopLoss || execution.entryPrice !== checked.entryPrice) return;

    if ((execution.marketType ?? 'FUTURES') !== 'FUTURES') {
      this.tradesLeftAlone.warnOnce('spotExchangeWallet', execution, wallet);
      return;
    }

    const currentStop = parseNumeric(execution.stopLoss);
    const hasStopOrderOnExchange = Boolean(execution.stopLossAlgoId ?? execution.stopLossOrderId);
    if (!currentStop || !hasStopOrderOnExchange) {
      this.tradesLeftAlone.warnOnce('noExchangeStopToTighten', execution, wallet);
      return;
    }

    if (!check.newStopLoss) return;

    const tightenedStop = await roundToExchangeTick(execution.symbol, check.newStopLoss);
    const isTighter = execution.side === 'LONG' ? tightenedStop > currentStop : tightenedStop < currentStop;
    if (!isTighter) return;

    const movedStop = await this.moveExchangeStop(execution, wallet, { from: currentStop, to: tightenedStop });
    if (!movedStop) return;

    const originalStopLoss = (parseNumeric(execution.originalStopLoss) || currentStop).toString();
    const leg = placedLegOf({ wallet, execution, field: 'stopLoss', result: movedStop, update: { stopLoss: tightenedStop.toString(), originalStopLoss } });
    const { missed } = await linkPlacedLegs({ executionId: execution.id, symbol: execution.symbol, legs: [leg] });
    if (missed.length > 0) return;

    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      oldStopLoss: currentStop,
      newStopLoss: tightenedStop,
      reason: check.reason,
    }, 'Moved the exchange stop to the tightened price');
  }

  private async moveExchangeStop(
    execution: TradeExecution,
    wallet: Wallet,
    stop: { from: number; to: number },
  ): Promise<ProtectionOrderResult | null> {
    try {
      const movedStop = await updateStopLossOrder({
        wallet,
        symbol: execution.symbol,
        side: execution.side,
        quantity: parseNumeric(execution.quantity),
        triggerPrice: stop.to,
        marketType: 'FUTURES',
        currentAlgoId: execution.stopLossAlgoId,
        currentOrderId: execution.stopLossOrderId,
        currentTriggerPrice: execution.stopLoss,
        executionId: execution.id,
      });
      this.executionsAlertedForRefusedStop.delete(execution.id);
      return movedStop;
    } catch (error) {
      if (error instanceof BinanceIpBannedError) throw error;
      this.reportRefusedStop(execution, stop, error);
      return null;
    }
  }

  private reportRefusedStop(execution: TradeExecution, stop: { from: number; to: number }, error: unknown): void {
    const refusal = serializeError(error);

    logger.error({
      executionId: execution.id,
      symbol: execution.symbol,
      stopLoss: stop.from,
      refusedStopLoss: stop.to,
      error: refusal,
    }, 'Exchange refused the tightened stop: the stop order and the row stay as they were');

    if (this.executionsAlertedForRefusedStop.has(execution.id)) return;
    this.executionsAlertedForRefusedStop.add(execution.id);

    getWebSocketService()?.emitRiskAlert(execution.walletId, {
      type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
      level: RISK_ALERT_LEVELS.WARNING,
      positionId: execution.id,
      symbol: execution.symbol,
      message: `Stop loss was not moved to ${stop.to} and stays at ${stop.from}: ${refusal}`,
      translation: {
        key: 'stopNotMoved',
        params: { symbol: execution.symbol, from: String(stop.from), to: String(stop.to), reason: refusal },
      },
      timestamp: Date.now(),
    });
  }
}
