import { OPPORTUNITY_COST_CONFIG } from '@marketmind/types';
import { countCandlesHeld, type CandleTimes } from '@marketmind/utils';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { db } from '../../db';
import { klines, tradeExecutions, type TradeExecution } from '../../db/schema';
import { getIntervalMs } from '../../utils/interval-ms';
import { readOpportunityCostConfigs } from './opportunity-cost-config';
import { calculatePriceMovementPercent, parseNumeric, type OpportunityCostConfig } from './opportunity-cost-types';

const CANDLES_SEARCHED = 3;

export interface ClosedCandleOfAMarket {
  symbol: string;
  interval: string;
  currentPrice: number;
}

const lastClosedCandles = async (symbol: string, interval: string): Promise<CandleTimes[]> => {
  const now = Date.now();
  const candles = await db
    .select({ openTime: klines.openTime, closeTime: klines.closeTime })
    .from(klines)
    .where(and(
      eq(klines.symbol, symbol),
      eq(klines.interval, interval),
      gte(klines.openTime, new Date(now - CANDLES_SEARCHED * getIntervalMs(interval))),
      lte(klines.closeTime, new Date(now))
    ))
    .orderBy(asc(klines.openTime));

  return candles.map(({ openTime, closeTime }) => ({ openTime: openTime.getTime(), closeTime: closeTime.getTime() }));
};

const storeBarsInTrade = async (
  trade: TradeExecution,
  { barsInTrade, currentPrice, config }: { barsInTrade: number; currentPrice: number; config: OpportunityCostConfig | undefined }
): Promise<void> => {
  const entryPrice = parseNumeric(trade.entryPrice);
  const highestPrice = Math.max(parseNumeric(trade.highestPriceSinceEntry) || entryPrice, currentPrice);
  const lowestPrice = Math.min(parseNumeric(trade.lowestPriceSinceEntry) || entryPrice, currentPrice);
  const threshold = config?.stalePriceThresholdPercent ?? OPPORTUNITY_COST_CONFIG.DEFAULT_STALE_THRESHOLD_PERCENT;
  const priceMovementPercent = calculatePriceMovementPercent(entryPrice, highestPrice, lowestPrice);

  await db
    .update(tradeExecutions)
    .set({
      barsInTrade,
      highestPriceSinceEntry: highestPrice.toString(),
      lowestPriceSinceEntry: lowestPrice.toString(),
      updatedAt: new Date(),
      ...(priceMovementPercent >= threshold ? { lastPriceMovementBar: barsInTrade } : {}),
    })
    .where(and(eq(tradeExecutions.id, trade.id), eq(tradeExecutions.status, 'open')));
};

export class HeldCandleCounter {
  private readonly lastCountedCandleByTrade = new Map<string, number>();

  async countClosedCandle({ symbol, interval, currentPrice }: ClosedCandleOfAMarket): Promise<void> {
    const openTrades = await db
      .select()
      .from(tradeExecutions)
      .where(and(
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.entryInterval, interval),
        eq(tradeExecutions.status, 'open')
      ));
    if (openTrades.length === 0) return;

    const closedCandles = await lastClosedCandles(symbol, interval);
    const configByWallet = await readOpportunityCostConfigs(openTrades.map((trade) => trade.walletId));

    for (const trade of openTrades) {
      const lastCounted = this.lastCountedCandleByTrade.get(trade.id);
      const { barsInTrade, lastCountedOpenTime } = countCandlesHeld({
        barsInTrade: trade.barsInTrade ?? 0,
        openedAt: trade.openedAt.getTime(),
        lastCountedOpenTime: lastCounted ?? null,
        closedCandles,
      });
      if (lastCountedOpenTime === null || lastCountedOpenTime === lastCounted) continue;

      this.lastCountedCandleByTrade.set(trade.id, lastCountedOpenTime);
      try {
        await storeBarsInTrade(trade, { barsInTrade, currentPrice, config: configByWallet.get(trade.walletId) });
      } catch (error) {
        if (lastCounted === undefined) this.lastCountedCandleByTrade.delete(trade.id);
        else this.lastCountedCandleByTrade.set(trade.id, lastCounted);
        throw error;
      }
    }
  }

  forgetClosedTrades(openExecutions: TradeExecution[]): void {
    const openIds = new Set(openExecutions.map((execution) => execution.id));
    for (const executionId of this.lastCountedCandleByTrade.keys()) {
      if (!openIds.has(executionId)) this.lastCountedCandleByTrade.delete(executionId);
    }
  }
}
