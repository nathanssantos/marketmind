import type { TimeInterval, MarketType } from '@marketmind/types';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '../../db';
import { customSymbolComponents, klines } from '../../db/schema';
import { logger } from '../../logging/logger';
import { smartBackfillKlines } from '../binance/binance-historical';
import { inSeries, type StoredKline } from '../klines/stored-klines';
import type { ComponentState, CustomSymbolState } from './custom-symbol-helpers';

const COMPONENT_BACKFILL_TARGET = 5_000;
const MAX_COMPONENT_KLINES = 20_000;
const INSERT_BATCH_SIZE = 500;
export const INDEX_PRICE_DECIMALS = 8;

export interface OpenTimeRange {
  from?: Date;
  to?: Date;
}

interface ComponentKline {
  closeTime: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  quoteVolume: number;
}

interface ComponentRows {
  rows: StoredKline[];
  marketType: MarketType;
}

type IndexKline = typeof klines.$inferInsert;

const OTHER_MARKET: Record<MarketType, MarketType> = { SPOT: 'FUTURES', FUTURES: 'SPOT' };

const readNewestKlines = (symbol: string, interval: TimeInterval, marketType: MarketType, { from, to }: OpenTimeRange): Promise<StoredKline[]> =>
  db.query.klines.findMany({
    where: and(
      ...inSeries({ symbol, interval, marketType }),
      ...(from ? [gte(klines.openTime, from)] : []),
      ...(to ? [lte(klines.openTime, to)] : []),
    ),
    orderBy: [desc(klines.openTime)],
    limit: MAX_COMPONENT_KLINES,
  });

const readStoredRows = async ({ symbol, marketType }: ComponentState, interval: TimeInterval, range: OpenTimeRange): Promise<ComponentRows> => {
  const configured = { rows: await readNewestKlines(symbol, interval, marketType, range), marketType };
  if (configured.rows.length > 0) return configured;

  const otherMarket = OTHER_MARKET[marketType];
  const rows = await readNewestKlines(symbol, interval, otherMarket, range);
  if (rows.length === 0) return configured;
  logger.info({ symbol, configured: marketType, used: otherMarket, count: rows.length }, 'Custom symbol component falling back to alternate marketType');
  return { rows, marketType: otherMarket };
};

const refreshRows = async (symbol: string, interval: TimeInterval, range: OpenTimeRange, stored: ComponentRows): Promise<ComponentRows> => {
  const storedCount = stored.rows.length;
  try {
    const target = storedCount === 0 ? COMPONENT_BACKFILL_TARGET : Math.min(storedCount, COMPONENT_BACKFILL_TARGET);
    const { downloaded, totalInDb } = await smartBackfillKlines(symbol, interval, target, 'FUTURES');
    if (downloaded > 0) {
      const rows = await readNewestKlines(symbol, interval, 'FUTURES', range);
      logger.info({ symbol, interval, downloaded, totalInDb }, 'Custom symbol component klines refreshed (FUTURES)');
      return { rows, marketType: 'FUTURES' };
    }
    if (storedCount > 0) return stored;

    const spotResult = await smartBackfillKlines(symbol, interval, COMPONENT_BACKFILL_TARGET, 'SPOT');
    if (spotResult.totalInDb + spotResult.downloaded === 0) return stored;
    return { rows: await readNewestKlines(symbol, interval, 'SPOT', range), marketType: 'SPOT' };
  } catch (error) {
    logger.warn({ symbol, interval, error }, 'Custom symbol component Binance backfill failed');
    return stored;
  }
};

const loadComponentKlines = async (component: ComponentState, interval: TimeInterval, range: OpenTimeRange): Promise<Map<number, ComponentKline>> => {
  const { rows, marketType } = await refreshRows(component.symbol, interval, range, await readStoredRows(component, interval, range));

  if (rows.length > 0 && marketType !== component.marketType) {
    await db.update(customSymbolComponents).set({ marketType }).where(eq(customSymbolComponents.id, component.id));
    component.marketType = marketType;
  }

  return new Map(rows.map(({ openTime, closeTime, open, high, low, close, quoteVolume }) => [openTime.getTime(), {
    closeTime,
    open: parseFloat(open),
    high: parseFloat(high),
    low: parseFloat(low),
    close: parseFloat(close),
    quoteVolume: quoteVolume ? parseFloat(quoteVolume) : 0,
  }]));
};

interface WeightedComponent {
  weight: number;
  basePrice: number;
  klines: Map<number, ComponentKline>;
}

const usableComponentsOf = (
  { symbol, components }: CustomSymbolState,
  interval: TimeInterval,
  klinesBySymbol: Map<string, Map<number, ComponentKline>>,
): WeightedComponent[] => {
  const usable = components.flatMap((component) => {
    const componentKlines = klinesBySymbol.get(component.symbol);
    return componentKlines && componentKlines.size > 0 && component.basePrice > 0 ? [{ ...component, klines: componentKlines }] : [];
  });
  if (usable.length === 0) {
    logger.warn({ symbol, interval }, 'Custom symbol backfill: no usable components');
    return [];
  }
  if (usable.length < components.length) {
    const usableSymbols = new Set(usable.map((component) => component.symbol));
    const skipped = components.map((component) => component.symbol).filter((componentSymbol) => !usableSymbols.has(componentSymbol));
    logger.warn(
      { symbol, skipped, used: usable.length, total: components.length },
      'Custom symbol backfill: skipping components without klines, weights renormalized',
    );
  }

  const totalWeight = usable.reduce((sum, { weight }) => sum + weight, 0);
  return usable.map(({ weight, basePrice, klines: componentKlines }) => ({
    weight: totalWeight > 0 ? weight / totalWeight : 1 / usable.length,
    basePrice,
    klines: componentKlines,
  }));
};

const indexKlineAt = (openTime: number, { symbol, baseValue }: CustomSymbolState, interval: TimeInterval, components: WeightedComponent[]): IndexKline | null => {
  const total = { open: 0, high: 0, low: 0, close: 0, volume: 0 };
  let closeTime = new Date(openTime);

  for (const { weight, basePrice, klines: componentKlines } of components) {
    const kline = componentKlines.get(openTime);
    if (!kline) return null;
    total.open += weight * (kline.open / basePrice);
    total.high += weight * (kline.high / basePrice);
    total.low += weight * (kline.low / basePrice);
    total.close += weight * (kline.close / basePrice);
    total.volume += weight * kline.quoteVolume;
    closeTime = kline.closeTime;
  }

  const priceOf = (relativePrice: number): string => (baseValue * relativePrice).toFixed(INDEX_PRICE_DECIMALS);
  const volume = total.volume.toFixed(INDEX_PRICE_DECIMALS);
  return {
    symbol,
    interval,
    marketType: 'SPOT',
    openTime: new Date(openTime),
    closeTime,
    open: priceOf(total.open),
    high: priceOf(total.high),
    low: priceOf(total.low),
    close: priceOf(total.close),
    volume,
    quoteVolume: volume,
    trades: 0,
    takerBuyBaseVolume: '0',
    takerBuyQuoteVolume: '0',
  };
};

const saveIndexKlines = async (batch: IndexKline[]): Promise<void> => {
  try {
    await db.insert(klines)
      .values(batch)
      .onConflictDoUpdate({
        target: [klines.symbol, klines.interval, klines.marketType, klines.openTime],
        set: {
          open: sql`excluded.open`,
          high: sql`excluded.high`,
          low: sql`excluded.low`,
          close: sql`excluded.close`,
          volume: sql`excluded.volume`,
        },
      });
  } catch (error) {
    logger.warn({ error, batchSize: batch.length }, 'Batch kline insert failed, falling back to individual inserts');
    for (const kline of batch) {
      await db.insert(klines).values(kline).onConflictDoNothing().catch((insertError: unknown) => {
        logger.trace({ symbol: kline.symbol, openTime: kline.openTime, error: insertError }, 'Could not insert an index kline');
      });
    }
  }
};

export const backfillIndexKlines = async (state: CustomSymbolState, interval: TimeInterval, range: OpenTimeRange = {}): Promise<void> => {
  const klinesBySymbol = new Map<string, Map<number, ComponentKline>>();
  for (const component of state.components) {
    klinesBySymbol.set(component.symbol, await loadComponentKlines(component, interval, range));
  }

  const components = usableComponentsOf(state, interval, klinesBySymbol);
  const [firstComponent] = components;
  if (!firstComponent) return;

  const indexKlines = [...firstComponent.klines.keys()]
    .sort((a, b) => a - b)
    .map((openTime) => indexKlineAt(openTime, state, interval, components))
    .filter((kline) => kline !== null);
  if (indexKlines.length === 0) return;

  for (let index = 0; index < indexKlines.length; index += INSERT_BATCH_SIZE) {
    await saveIndexKlines(indexKlines.slice(index, index + INSERT_BATCH_SIZE));
  }

  logger.info({ symbol: state.symbol, interval, count: indexKlines.length }, 'Custom symbol klines backfilled');
};
