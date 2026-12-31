import { EXCHANGE_IDS, type MarketType } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { symbolTrailingStopOverrides } from '../../db/schema';
import { getMinNotionalFilterService, type SymbolFilters } from '../../services/auto-trading/min-notional-filter';
import { walletQueries } from '../../services/database/walletQueries';
import { MIN_NOTIONAL_OF_AN_UNLISTED_SYMBOL } from '../../services/trading/order-quantity';
import { placementColumnsAfter, withPlacementsInForce } from '../../services/trailing-stop/trailing-stop-placement';
import { protectedProcedure, router } from '../../trpc';
import { firstRowOf } from '../../utils/first-row';
import { badRequest } from '../../utils/trpc-errors';
import { intervalSchema } from '../kline/shared';

const PRICE_DECIMALS_STORED = 8;

const staysPositiveWhenStored = (price: string): boolean =>
  Number.isFinite(Number(price)) && Number(Number(price).toFixed(PRICE_DECIMALS_STORED)) > 0;

const refuseActivationPriceThatCannotBeStored = (price: string | null | undefined): void => {
  if (typeof price !== 'string' || staysPositiveWhenStored(price)) return;
  throw badRequest(`The trailing activation price must be positive with up to ${PRICE_DECIMALS_STORED} decimals, received "${price}"`);
};

const STOCK_SYMBOL_FILTERS = { minNotional: 1, minQty: 1, stepSize: 1, tickSize: 0.01 } as const;

const FILTERS_OF_AN_UNLISTED_SYMBOL: Record<MarketType, SymbolFilters> = {
  FUTURES: { minNotional: MIN_NOTIONAL_OF_AN_UNLISTED_SYMBOL, minQty: 0, stepSize: 0, tickSize: 0 },
  SPOT: { minNotional: 10, minQty: 0, stepSize: 0, tickSize: 0 },
};

export const marketDataRouter = router({

  getSymbolTrailingConfig: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
      })
    )
    .query(async ({ input, ctx }) => {
      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      const override = await ctx.db.query.symbolTrailingStopOverrides.findFirst({
        where: and(
          eq(symbolTrailingStopOverrides.walletId, input.walletId),
          eq(symbolTrailingStopOverrides.symbol, input.symbol)
        ),
      });

      return override ? withPlacementsInForce(override) : null;
    }),

  updateSymbolTrailingConfig: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        useIndividualConfig: z.boolean().optional(),
        trailingStopEnabled: z.boolean().nullable().optional(),
        trailingActivationPercentLong: z.string().nullable().optional(),
        trailingActivationPercentShort: z.string().nullable().optional(),
        trailingActivationPriceLong: z.string().nullable().optional(),
        trailingActivationPriceShort: z.string().nullable().optional(),
        trailingDistancePercentLong: z.string().nullable().optional(),
        trailingDistancePercentShort: z.string().nullable().optional(),
        useAdaptiveTrailing: z.boolean().nullable().optional(),
        useProfitLockDistance: z.boolean().nullable().optional(),
        trailingDistanceMode: z.enum(['auto', 'fixed']).nullable().optional(),
        trailingStopOffsetPercent: z.string().nullable().optional(),
        trailingActivationModeLong: z.enum(['auto', 'manual']).nullable().optional(),
        trailingActivationModeShort: z.enum(['auto', 'manual']).nullable().optional(),
        manualTrailingActivatedLong: z.boolean().nullable().optional(),
        manualTrailingActivatedShort: z.boolean().nullable().optional(),
        indicatorInterval: intervalSchema.nullable().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      const { walletId, symbol, ...fields } = input;
      refuseActivationPriceThatCannotBeStored(fields.trailingActivationPriceLong);
      refuseActivationPriceThatCannotBeStored(fields.trailingActivationPriceShort);

      const existing = await ctx.db.query.symbolTrailingStopOverrides.findFirst({
        where: and(
          eq(symbolTrailingStopOverrides.walletId, walletId),
          eq(symbolTrailingStopOverrides.symbol, symbol)
        ),
      });

      if (existing) {
        const updated = await ctx.db
          .update(symbolTrailingStopOverrides)
          .set({ ...fields, ...placementColumnsAfter(await withPlacementsInForce(existing), fields), updatedAt: new Date() })
          .where(eq(symbolTrailingStopOverrides.id, existing.id))
          .returning();
        return firstRowOf(updated);
      }

      const created = await ctx.db
        .insert(symbolTrailingStopOverrides)
        .values({
          walletId,
          symbol,
          useIndividualConfig: fields.useIndividualConfig ?? false,
          trailingStopEnabled: fields.trailingStopEnabled ?? null,
          trailingDistancePercentLong: fields.trailingDistancePercentLong ?? null,
          trailingDistancePercentShort: fields.trailingDistancePercentShort ?? null,
          useAdaptiveTrailing: fields.useAdaptiveTrailing ?? null,
          useProfitLockDistance: fields.useProfitLockDistance ?? null,
          trailingDistanceMode: fields.trailingDistanceMode ?? null,
          trailingStopOffsetPercent: fields.trailingStopOffsetPercent ?? null,
          indicatorInterval: fields.indicatorInterval ?? null,
          ...placementColumnsAfter(null, fields),
        })
        .returning();
      return firstRowOf(created);
    }),

  getSymbolFilters: protectedProcedure
    .input(z.object({
      symbol: z.string(),
      marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
      exchange: z.enum(EXCHANGE_IDS).default('BINANCE'),
    }))
    .query(async ({ input }) => {
      if (input.exchange === 'INTERACTIVE_BROKERS') return STOCK_SYMBOL_FILTERS;
      const symbolFilters = await getMinNotionalFilterService().getSymbolFilters(input.marketType);
      return symbolFilters.get(input.symbol) ?? FILTERS_OF_AN_UNLISTED_SYMBOL[input.marketType];
    }),
});
