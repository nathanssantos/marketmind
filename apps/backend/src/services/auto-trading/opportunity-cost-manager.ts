import type { MarketType } from '@marketmind/types';
import { OPPORTUNITY_COST_CONFIG } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import type { TradeExecution, Wallet } from '../../db/schema';
import { tradeExecutions, wallets } from '../../db/schema';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { isPaperWallet } from '../binance/binance-client';
import { emitPositionClose } from '../income-events';
import { priceCache } from '../market-data/price-cache';
import { withProtectionTurn } from '../protection/protection-turn';
import { closeExecutionAndBroadcast } from '../wallets/wallet-broadcast';
import { getWebSocketService } from '../websocket';
import { ExchangeStopTightener } from './exchange-stop-tightener';
import { HeldCandleCounter, type ClosedCandleOfAMarket } from './held-candle-counter';
import { readOpportunityCostConfigs } from './opportunity-cost-config';
import { parseNumeric, type OpportunityCostConfig, type StaleTradeCheck } from './opportunity-cost-types';
import { checkStaleTrade } from './stale-trade-check';
import { TradesLeftAloneLog } from './trades-left-alone-log';

export class OpportunityCostManagerService {
  private readonly ALERT_COOLDOWN_MS = OPPORTUNITY_COST_CONFIG.ALERT_COOLDOWN_MS;
  private readonly tradesLeftAlone = new TradesLeftAloneLog();
  private readonly exchangeStops = new ExchangeStopTightener(this.tradesLeftAlone);
  private readonly heldCandles = new HeldCandleCounter();

  countClosedCandle(candle: ClosedCandleOfAMarket): Promise<void> {
    return this.heldCandles.countClosedCandle(candle);
  }

  async checkAllPositions(): Promise<StaleTradeCheck[]> {
    const results: StaleTradeCheck[] = [];

    const openExecutions = await db
      .select()
      .from(tradeExecutions)
      .where(eq(tradeExecutions.status, 'open'));

    this.heldCandles.forgetClosedTrades(openExecutions);
    if (openExecutions.length === 0) return results;

    const executionsByWallet = new Map<string, TradeExecution[]>();
    for (const execution of openExecutions) {
      const existing = executionsByWallet.get(execution.walletId) ?? [];
      existing.push(execution);
      executionsByWallet.set(execution.walletId, existing);
    }

    const configByWallet = await readOpportunityCostConfigs([...executionsByWallet.keys()]);

    for (const [walletId, executions] of executionsByWallet) {
      const config = configByWallet.get(walletId);
      if (!config?.opportunityCostEnabled) continue;

      for (const execution of executions) {
        const check = await this.checkAndHandle(execution, config);
        if (check) results.push(check);
      }
    }

    return results;
  }

  private async checkAndHandle(execution: TradeExecution, config: OpportunityCostConfig): Promise<StaleTradeCheck | null> {
    let check: StaleTradeCheck | null = null;
    try {
      const currentPrice = await this.getCurrentPrice(execution.symbol, execution.marketType ?? 'FUTURES');
      if (!currentPrice) return null;

      check = checkStaleTrade(execution, config, currentPrice);
      if (check.recommendedAction !== 'NONE') await this.handleStalePosition(execution, check, currentPrice);
    } catch (error) {
      logger.error({
        executionId: execution.id,
        symbol: execution.symbol,
        error: serializeError(error),
      }, 'Error checking opportunity cost for position');
    }
    return check;
  }

  async handleStalePosition(
    execution: TradeExecution,
    check: StaleTradeCheck,
    currentPrice: number
  ): Promise<void> {
    switch (check.recommendedAction) {
      case 'ALERT':
        await this.sendStaleTradeAlert(execution, check);
        break;
      case 'TIGHTEN':
        await this.tightenStop(execution, check);
        break;
      case 'CLOSE':
        await this.closeStaleTrade(execution, check, currentPrice);
        break;
      case 'NONE':
        break;
    }
  }

  private async tightenStop(execution: TradeExecution, check: StaleTradeCheck): Promise<void> {
    const wsService = getWebSocketService();
    const wallet = await this.walletOf(execution);

    if (wallet && !isPaperWallet(wallet)) {
      await withProtectionTurn(execution.id, () => this.exchangeStops.tighten(execution, wallet, check));
      return;
    }
    if (!check.newStopLoss) return;

    await this.applyStopTightening(execution, check.newStopLoss, check.reason);
    wsService?.emitPositionUpdate(execution.walletId, { ...execution, stopLoss: check.newStopLoss.toString() });
  }

  private async closeStaleTrade(execution: TradeExecution, check: StaleTradeCheck, currentPrice: number): Promise<void> {
    const wsService = getWebSocketService();
    const wallet = await this.walletOf(execution);

    if (wallet && !isPaperWallet(wallet)) {
      this.tradesLeftAlone.warnOnce('autoCloseOnExchangeWallet', execution, wallet);
      return;
    }

    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      barsInTrade: check.barsInTrade,
      reason: check.reason,
    }, 'Auto-closing stale trade');

    const accumulatedFunding = parseNumeric(execution.accumulatedFunding);
    const pnlResult = calculatePnl({
      entryPrice: parseNumeric(execution.entryPrice),
      exitPrice: currentPrice,
      quantity: parseNumeric(execution.quantity),
      side: execution.side,
      marketType: execution.marketType ?? 'FUTURES',
      leverage: execution.leverage ?? 1,
      accumulatedFunding,
    });

    await closeExecutionAndBroadcast(execution, {
      exitPrice: currentPrice,
      exitReason: 'STALE_TRADE',
      exitSource: 'OPPORTUNITY_COST',
      pnl: pnlResult.netPnl + parseNumeric(execution.partialClosePnl),
      pnlPercent: pnlResult.pnlPercent,
      fees: pnlResult.totalFees,
    });

    if (wallet) {
      await emitPositionClose({
        wallet,
        execution: { id: execution.id, userId: execution.userId, symbol: execution.symbol },
        grossPnl: pnlResult.grossPnl,
        totalFees: pnlResult.totalFees,
        accumulatedFunding,
      });
    }

    wsService?.emitPositionUpdate(execution.walletId, {
      ...execution,
      status: 'closed',
      exitPrice: currentPrice.toString(),
      exitReason: 'STALE_TRADE',
    });
    wsService?.emitNotification(execution.walletId, {
      type: 'warning',
      title: 'Trade Auto-Closed',
      message: `${execution.symbol} closed due to stale trade (${check.barsInTrade} bars)`,
    });
  }

  private async walletOf(execution: TradeExecution): Promise<Wallet | undefined> {
    const [wallet] = await db
      .select()
      .from(wallets)
      .where(eq(wallets.id, execution.walletId))
      .limit(1);
    return wallet;
  }

  private async applyStopTightening(
    execution: TradeExecution,
    newStopLoss: number,
    reason?: string
  ): Promise<void> {
    const currentStopLoss = parseNumeric(execution.stopLoss);
    const originalStopLoss = parseNumeric(execution.originalStopLoss) || currentStopLoss;

    await db
      .update(tradeExecutions)
      .set({
        stopLoss: newStopLoss.toString(),
        originalStopLoss: originalStopLoss.toString(),
        updatedAt: new Date(),
      })
      .where(eq(tradeExecutions.id, execution.id));

    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      oldStopLoss: currentStopLoss,
      newStopLoss,
      reason,
    }, 'Applied time-based stop tightening');
  }

  private async sendStaleTradeAlert(
    execution: TradeExecution,
    check: StaleTradeCheck
  ): Promise<void> {
    const now = new Date();
    const lastAlertTime = execution.opportunityCostAlertSentAt?.getTime() ?? 0;

    if (now.getTime() - lastAlertTime < this.ALERT_COOLDOWN_MS) {
      return;
    }

    await db
      .update(tradeExecutions)
      .set({
        opportunityCostAlertSentAt: now,
        updatedAt: now,
      })
      .where(eq(tradeExecutions.id, execution.id));

    const wsService = getWebSocketService();
    if (wsService) {
      wsService.emitNotification(execution.walletId, {
        type: 'warning',
        title: 'Stale Trade Alert',
        message: `${execution.symbol} has been in trade for ${check.barsInTrade} bars with only ${check.priceMovementPercent.toFixed(2)}% movement`,
      });
    }

    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      barsInTrade: check.barsInTrade,
      priceMovementPercent: check.priceMovementPercent,
    }, 'Sent stale trade alert');
  }

  private async getCurrentPrice(symbol: string, marketType: MarketType): Promise<number | null> {
    try {
      return await priceCache.fetchPrice(symbol, marketType);
    } catch (error) {
      logger.error({
        symbol,
        marketType,
        error: serializeError(error),
      }, 'Error fetching current price');
      return null;
    }
  }
}

export const opportunityCostManagerService = new OpportunityCostManagerService();
