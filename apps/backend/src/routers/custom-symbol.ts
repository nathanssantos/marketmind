import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { customSymbolComponents, customSymbols } from '../db/schema';
import { logger } from '../logging/logger';
import {
  computeWeights,
  DEFAULT_REBALANCE_DAYS,
  fetchBinancePrice,
  fetchComponentMarketCaps,
  type WeightingMethod,
} from '../services/custom-symbols/custom-symbol-helpers';
import { getCustomSymbolService } from '../services/custom-symbols/custom-symbol-service';
import { protectedProcedure, router } from '../trpc';
import { conflict, internalServerError, notFound, preconditionFailed } from '../utils/trpc-errors';

const MAX_TICKER_LENGTH = 30;

const weightingMethodSchema = z.enum(['EQUAL', 'MARKET_CAP', 'CAPPED_MARKET_CAP', 'SQRT_MARKET_CAP', 'MANUAL']);
const categorySchema = z.enum(['politics', 'defi', 'gaming', 'ai', 'other']);

const componentSchema = z.object({
  symbol: z.string().toUpperCase(),
  marketType: z.enum(['SPOT', 'FUTURES']).default('SPOT'),
  coingeckoId: z.string().optional(),
  weight: z.number().min(0).max(1).optional(),
});

type ComponentInput = z.output<typeof componentSchema>;

const resolveWeights = async (method: WeightingMethod, components: ComponentInput[], capPercent?: number): Promise<number[]> => {
  const equalShare = 1 / components.length;
  if (method === 'MANUAL') return components.map(({ weight }) => weight ?? equalShare);
  const marketCaps = await fetchComponentMarketCaps(components);
  return marketCaps ? computeWeights(method, marketCaps, capPercent) : components.map(() => equalShare);
};

const fetchBasePrices = async (components: ComponentInput[]): Promise<Map<string, string>> => {
  const basePrices = new Map<string, string>();
  for (const { symbol } of components) {
    try {
      basePrices.set(symbol, (await fetchBinancePrice(symbol)).toString());
    } catch (error) {
      logger.warn({ symbol, error }, 'Failed to fetch base price for component');
    }
  }
  return basePrices;
};

const insertComponents = async (
  customSymbolId: number,
  { components, weights, basePrices }: { components: ComponentInput[]; weights: number[]; basePrices: Map<string, string | null> },
): Promise<void> => {
  await db.insert(customSymbolComponents).values(
    components.map(({ symbol, marketType, coingeckoId }, index) => ({
      customSymbolId,
      symbol,
      marketType,
      coingeckoId,
      weight: String(weights[index]),
      basePrice: basePrices.get(symbol) ?? null,
    })),
  );
};

export const customSymbolRouter = router({
  list: protectedProcedure.query(async () => {
    const symbols = await db.query.customSymbols.findMany({
      where: eq(customSymbols.isActive, true),
    });

    if (symbols.length === 0) return [];

    const allComponents = await db.query.customSymbolComponents.findMany({
      where: eq(customSymbolComponents.isActive, true),
    });

    return symbols.map((cs) => ({
      ...cs,
      baseValue: parseFloat(cs.baseValue),
      capPercent: cs.capPercent ? parseFloat(cs.capPercent) : null,
      components: allComponents.filter(({ customSymbolId }) => customSymbolId === cs.id).map((c) => ({
        ...c,
        weight: parseFloat(c.weight),
        basePrice: c.basePrice ? parseFloat(c.basePrice) : null,
      })),
    }));
  }),

  create: protectedProcedure
    .input(z.object({
      symbol: z.string().min(2).max(MAX_TICKER_LENGTH).toUpperCase(),
      name: z.string().min(2).max(100),
      description: z.string().optional(),
      category: categorySchema,
      baseValue: z.number().positive().default(100),
      weightingMethod: weightingMethodSchema.default('CAPPED_MARKET_CAP'),
      capPercent: z.number().min(1).max(100).optional(),
      rebalanceIntervalDays: z.number().min(1).default(DEFAULT_REBALANCE_DAYS),
      components: z.array(componentSchema).min(2),
    }))
    .mutation(async ({ input }) => {
      const existing = await db.query.customSymbols.findFirst({
        where: eq(customSymbols.symbol, input.symbol),
      });
      if (existing) throw conflict(`Symbol ${input.symbol} already exists`);

      const weights = await resolveWeights(input.weightingMethod, input.components, input.capPercent);

      const basePrices = await fetchBasePrices(input.components);

      const [created] = await db.insert(customSymbols).values({
        symbol: input.symbol,
        name: input.name,
        description: input.description,
        category: input.category,
        baseValue: input.baseValue.toString(),
        weightingMethod: input.weightingMethod,
        capPercent: input.capPercent?.toString(),
        rebalanceIntervalDays: input.rebalanceIntervalDays,
        lastRebalancedAt: new Date(),
      }).returning();

      if (!created) throw internalServerError('Failed to create custom symbol');

      await insertComponents(created.id, { components: input.components, weights, basePrices });

      await getCustomSymbolService()?.hotLoad(input.symbol);
      void getCustomSymbolService()?.backfillKlines(input.symbol, '1h');

      return created;
    }),

  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      name: z.string().optional(),
      description: z.string().optional(),
      category: categorySchema.optional(),
      weightingMethod: weightingMethodSchema.optional(),
      capPercent: z.number().optional(),
      rebalanceIntervalDays: z.number().optional(),
      components: z.array(componentSchema).optional(),
    }))
    .mutation(async ({ input }) => {
      const { id, components, capPercent, ...updates } = input;

      const [updated] = await db.update(customSymbols)
        .set({ ...updates, capPercent: capPercent?.toString(), updatedAt: new Date() })
        .where(eq(customSymbols.id, id))
        .returning();

      if (!updated) throw notFound('Custom symbol');

      if (components) {
        const existingComponents = await db.query.customSymbolComponents.findMany({
          where: eq(customSymbolComponents.customSymbolId, id),
        });
        const basePrices = new Map(existingComponents.map(({ symbol, basePrice }) => [symbol, basePrice]));

        await db.delete(customSymbolComponents)
          .where(eq(customSymbolComponents.customSymbolId, id));

        const currentCapPercent = updated.capPercent ? parseFloat(updated.capPercent) : undefined;
        const weights = await resolveWeights(updated.weightingMethod, components, capPercent ?? currentCapPercent);
        await insertComponents(id, { components, weights, basePrices });
      }

      await getCustomSymbolService()?.hotLoad(updated.symbol);
      return updated;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const [deleted] = await db.update(customSymbols)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(customSymbols.id, input.id))
        .returning();

      if (!deleted) throw notFound('Custom symbol');

      await getCustomSymbolService()?.remove(deleted.symbol);
      return { success: true };
    }),

  rebalance: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const service = getCustomSymbolService();
      if (!service) throw preconditionFailed('Custom symbol service not available');

      const cs = await db.query.customSymbols.findFirst({
        where: eq(customSymbols.id, input.id),
      });
      if (!cs) throw notFound('Custom symbol');

      const state = service.getDefinition(cs.symbol);
      if (!state) throw new TRPCError({ code: 'NOT_FOUND', message: 'Custom symbol not loaded' });

      await service.rebalanceSymbol(state);

      return { success: true };
    }),
});
