import type { TimeInterval } from '@marketmind/types';
import { and, eq, sql } from 'drizzle-orm';
import { TIME_MS } from '../../constants';
import { db } from '../../db';
import { customSymbolComponents, customSymbols } from '../../db/schema';
import { logger } from '../../logging/logger';
import { binancePriceStreamService, type PriceUpdate } from '../binance/binance-price-stream';
import { getWebSocketService } from '../websocket';
import {
  computeIndexPrice,
  computeWeights,
  fetchBinancePrice,
  fetchComponentMarketCaps,
  KLINE_INTERVALS,
  mapDbComponentToState,
  mapDbSymbolToState,
  type ComponentState,
  type CustomSymbolState,
} from './custom-symbol-helpers';
import { registerCustomSymbols, type CustomSymbolComponentStream } from './custom-symbol-registry';
import { backfillIndexKlines, type OpenTimeRange } from './index-kline-backfill';
import { LiveIndexKlines } from './live-index-klines';

const ENOUGH_KLINES_RATIO = 0.5;

const loadDefinition = async (row: typeof customSymbols.$inferSelect): Promise<CustomSymbolState> => {
  const components = await db.query.customSymbolComponents.findMany({
    where: and(eq(customSymbolComponents.customSymbolId, row.id), eq(customSymbolComponents.isActive, true)),
  });
  return mapDbSymbolToState(row, components.map(mapDbComponentToState));
};

const initializePrices = async (component: ComponentState): Promise<void> => {
  const { id, symbol, basePrice } = component;
  const hasBasePrice = basePrice > 0;
  try {
    const price = await fetchBinancePrice(symbol);
    component.currentPrice = price;
    if (hasBasePrice) return;
    component.basePrice = price;
    await db.update(customSymbolComponents).set({ basePrice: price.toString() }).where(eq(customSymbolComponents.id, id));
  } catch (error) {
    logger.warn({ symbol, error }, hasBasePrice ? 'Failed to fetch current price — falling back to base' : 'Failed to fetch base price');
    if (hasBasePrice) component.currentPrice = basePrice;
  }
};

export class CustomSymbolService {
  private readonly definitions = new Map<string, CustomSymbolState>();
  private readonly liveKlines = new LiveIndexKlines();
  private priceObserverRegistered = false;

  async start(): Promise<void> {
    const rows = await db.query.customSymbols.findMany({ where: eq(customSymbols.isActive, true) });
    for (const row of rows) {
      const state = await loadDefinition(row);
      this.definitions.set(state.symbol, state);
    }
    for (const { components } of this.definitions.values()) {
      for (const component of components) await initializePrices(component);
    }
    await this.rebalanceIfNeeded();
    this.subscribeToComponentStreams();
    void this.backfillAllActiveSymbols();
    logger.trace({ symbolCount: this.definitions.size }, 'Custom symbol service started');
  }

  isCustomSymbol(symbol: string): boolean {
    return this.definitions.has(symbol.toUpperCase());
  }

  getComponentSymbols(): CustomSymbolComponentStream[] {
    return [...this.definitions.values()].flatMap(({ components }) =>
      components.map(({ symbol, marketType }) => ({ symbol: symbol.toLowerCase(), marketType })));
  }

  getDefinition(symbol: string): CustomSymbolState | undefined {
    return this.definitions.get(symbol.toUpperCase());
  }

  async hotLoad(symbol: string): Promise<void> {
    const row = await db.query.customSymbols.findFirst({
      where: and(eq(customSymbols.symbol, symbol.toUpperCase()), eq(customSymbols.isActive, true)),
    });
    if (!row) return;

    const state = await loadDefinition(row);
    this.definitions.set(state.symbol, state);
    for (const component of state.components) await initializePrices(component);
    await binancePriceStreamService.reconcileSubscriptions();
  }

  async remove(symbol: string): Promise<void> {
    this.definitions.delete(symbol.toUpperCase());
    await binancePriceStreamService.reconcileSubscriptions();
  }

  async rebalanceSymbol(state: CustomSymbolState): Promise<void> {
    try {
      const marketCaps = await fetchComponentMarketCaps(state.components);
      if (!marketCaps) return;
      const weights = computeWeights(state.weightingMethod, marketCaps, state.capPercent ?? undefined);

      for (const [index, component] of state.components.entries()) {
        const weight = weights[index];
        if (weight === undefined) continue;
        component.weight = weight;
        await db.update(customSymbolComponents).set({ weight: weight.toString() }).where(eq(customSymbolComponents.id, component.id));
      }

      const rebalancedAt = new Date();
      await db.update(customSymbols).set({ lastRebalancedAt: rebalancedAt, updatedAt: rebalancedAt }).where(eq(customSymbols.id, state.id));
      state.lastRebalancedAt = rebalancedAt;
      logger.info({ symbol: state.symbol, weights }, 'Custom symbol rebalanced');
    } catch (error) {
      logger.warn({ symbol: state.symbol, error }, 'Failed to rebalance custom symbol');
    }
  }

  async ensureKlinesBackfilled(symbol: string, interval: TimeInterval, targetCount: number): Promise<void> {
    const { rows } = await db.execute<{ count: string }>(sql`
      SELECT COUNT(*) as count FROM klines
      WHERE symbol = ${symbol.toUpperCase()}
        AND interval = ${interval}
        AND market_type = 'SPOT'
    `);
    if (Number(rows[0]?.count) >= targetCount * ENOUGH_KLINES_RATIO) return;

    await this.backfillKlines(symbol, interval);
  }

  async backfillKlines(customSymbol: string, interval: TimeInterval, range: OpenTimeRange = {}): Promise<void> {
    const state = this.getDefinition(customSymbol);
    if (state) await backfillIndexKlines(state, interval, range);
  }

  private async rebalanceIfNeeded(): Promise<void> {
    for (const state of this.definitions.values()) {
      if (state.weightingMethod === 'MANUAL') continue;
      const daysSinceRebalance = state.lastRebalancedAt ? (Date.now() - state.lastRebalancedAt.getTime()) / TIME_MS.DAY : Infinity;
      if (daysSinceRebalance >= state.rebalanceIntervalDays) await this.rebalanceSymbol(state);
    }
  }

  private subscribeToComponentStreams(): void {
    if (this.priceObserverRegistered) return;
    this.priceObserverRegistered = true;

    binancePriceStreamService.onPriceUpdate((update) => this.onComponentPriceUpdate(update));

    for (const { components } of this.definitions.values()) {
      for (const { symbol, marketType } of components) binancePriceStreamService.subscribeSymbol(symbol, marketType);
    }
  }

  private onComponentPriceUpdate({ symbol, marketType, price, timestamp }: PriceUpdate): void {
    for (const state of this.definitions.values()) {
      const updated = state.components.find(
        (component) => component.symbol.toUpperCase() === symbol.toUpperCase() && component.marketType === marketType,
      );
      if (!updated) continue;

      updated.currentPrice = price;
      const indexPrice = computeIndexPrice(state);
      if (indexPrice <= 0 || isNaN(indexPrice)) continue;

      getWebSocketService()?.emitPriceUpdate(state.symbol, indexPrice, timestamp);
      this.liveKlines.applyPrice(state.symbol, indexPrice, timestamp);
    }
  }

  private async backfillAllActiveSymbols(): Promise<void> {
    for (const { symbol } of this.definitions.values()) {
      for (const interval of KLINE_INTERVALS) {
        try {
          await this.backfillKlines(symbol, interval);
        } catch (error) {
          logger.warn({ symbol, interval, error }, 'Failed to backfill custom symbol klines');
        }
      }
    }
  }
}

let instance: CustomSymbolService | null = null;

export const getCustomSymbolService = (): CustomSymbolService | null => instance;

export const startCustomSymbolService = async (): Promise<CustomSymbolService> => {
  instance = new CustomSymbolService();
  registerCustomSymbols(instance);
  await instance.start();
  return instance;
};
