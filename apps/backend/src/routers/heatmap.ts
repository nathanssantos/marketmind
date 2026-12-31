import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { heatmapAlwaysCollectSymbols } from '../db/schema';
import { liquidityHeatmapAggregator } from '../services/market-data/liquidity-heatmap-aggregator';
import { protectedProcedure, router } from '../trpc';

const MAX_SYMBOL_LENGTH = 20;
const symbolInputSchema = z.object({ symbol: z.string().min(1).max(MAX_SYMBOL_LENGTH).transform((symbol) => symbol.toUpperCase()) });

export const heatmapRouter = router({
  getAlwaysCollectSymbols: protectedProcedure
    .query(async ({ ctx }) => {
      const rows = await ctx.db.select().from(heatmapAlwaysCollectSymbols);
      return rows.map(r => r.symbol);
    }),

  addAlwaysCollectSymbol: protectedProcedure
    .input(symbolInputSchema)
    .mutation(async ({ ctx, input }) => {
      await ctx.db.insert(heatmapAlwaysCollectSymbols)
        .values({ symbol: input.symbol })
        .onConflictDoNothing();
      liquidityHeatmapAggregator.addSymbol(input.symbol);
      return { success: true };
    }),

  removeAlwaysCollectSymbol: protectedProcedure
    .input(symbolInputSchema)
    .mutation(async ({ ctx, input }) => {
      await ctx.db.delete(heatmapAlwaysCollectSymbols)
        .where(eq(heatmapAlwaysCollectSymbols.symbol, input.symbol));
      liquidityHeatmapAggregator.removeSymbol(input.symbol);
      return { success: true };
    }),
});
