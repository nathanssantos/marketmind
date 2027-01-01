import { INDICATOR_CATALOG, sanitizeIndicatorParams } from '@marketmind/trading-core';
import type { IndicatorParamValue } from '@marketmind/trading-core';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { userIndicators } from '../db/schema';
import { seedDefaultUserIndicators } from '../services/account/user-indicators';
import { protectedProcedure, router } from '../trpc';
import { generateEntityId } from '../utils/id';
import { parseIndicatorParams, stringifyIndicatorParams } from '../utils/profile-transformers';
import { badRequest, internalServerError, notFound } from '../utils/trpc-errors';

const MAX_CATALOG_TYPE_LENGTH = 64;
const MAX_LABEL_LENGTH = 120;

type IndicatorRow = typeof userIndicators.$inferSelect;

const rawParamsSchema = z.record(z.string(), z.unknown());

const assertCatalogType = (catalogType: string): void => {
  if (!INDICATOR_CATALOG[catalogType]) throw badRequest(`Unknown indicator type: ${catalogType}`);
};

const validateParams = (
  catalogType: string,
  raw: Record<string, unknown> | undefined,
): Record<string, IndicatorParamValue> => {
  const { params, errors } = sanitizeIndicatorParams(catalogType, raw ?? {});
  const blocking = errors.filter(({ message }) => !message.startsWith('Unknown param'));
  if (blocking.length > 0) {
    const reasons = blocking.map(({ field, message }) => `${field}: ${message}`);
    throw badRequest(`Invalid params: ${reasons.join('; ')}`);
  }
  return params;
};

const parseIndicator = (row: IndicatorRow): Omit<IndicatorRow, 'params' | 'userId'> & { params: Record<string, IndicatorParamValue> } => ({
  id: row.id,
  catalogType: row.catalogType,
  label: row.label,
  params: parseIndicatorParams(row.params),
  isCustom: row.isCustom,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const listIndicators = async (userId: string): Promise<ReturnType<typeof parseIndicator>[]> => {
  await seedDefaultUserIndicators(userId);
  const rows = await db
    .select()
    .from(userIndicators)
    .where(eq(userIndicators.userId, userId))
    .orderBy(asc(userIndicators.createdAt));
  return rows.map(parseIndicator);
};

const findIndicator = async (id: string, userId: string): Promise<IndicatorRow> => {
  const [row] = await db
    .select()
    .from(userIndicators)
    .where(and(eq(userIndicators.id, id), eq(userIndicators.userId, userId)))
    .limit(1);
  if (!row) throw notFound('Indicator');
  return row;
};

const insertCustomIndicator = async (
  userId: string,
  indicator: Pick<IndicatorRow, 'catalogType' | 'label' | 'params'>,
): Promise<ReturnType<typeof parseIndicator>> => {
  const now = new Date();
  const [row] = await db
    .insert(userIndicators)
    .values({ ...indicator, id: generateEntityId(), userId, isCustom: true, createdAt: now, updatedAt: now })
    .returning();
  if (!row) throw internalServerError('Indicator was not saved');
  return parseIndicator(row);
};

export const userIndicatorsRouter = router({
  list: protectedProcedure.query(({ ctx }) => listIndicators(ctx.user.id)),

  create: protectedProcedure
    .input(
      z.object({
        catalogType: z.string().min(1).max(MAX_CATALOG_TYPE_LENGTH),
        label: z.string().min(1).max(MAX_LABEL_LENGTH),
        params: rawParamsSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCatalogType(input.catalogType);
      const params = stringifyIndicatorParams(validateParams(input.catalogType, input.params));
      return insertCustomIndicator(ctx.user.id, { catalogType: input.catalogType, label: input.label, params });
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        label: z.string().min(1).max(MAX_LABEL_LENGTH).optional(),
        params: rawParamsSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, label, params } = input;

      const updates: Partial<typeof userIndicators.$inferInsert> = { updatedAt: new Date() };
      if (label !== undefined) updates.label = label;

      if (params !== undefined) {
        const existing = await findIndicator(id, ctx.user.id);
        updates.params = stringifyIndicatorParams(validateParams(existing.catalogType, params));
      }

      const [row] = await db
        .update(userIndicators)
        .set(updates)
        .where(and(eq(userIndicators.id, id), eq(userIndicators.userId, ctx.user.id)))
        .returning();

      if (!row) throw notFound('Indicator');

      return parseIndicator(row);
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const [row] = await db
        .delete(userIndicators)
        .where(and(eq(userIndicators.id, input.id), eq(userIndicators.userId, ctx.user.id)))
        .returning({ id: userIndicators.id });

      if (!row) throw notFound('Indicator');

      return { id: row.id };
    }),

  duplicate: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { catalogType, label, params } = await findIndicator(input.id, ctx.user.id);
      return insertCustomIndicator(ctx.user.id, { catalogType, label: `${label} (copy)`, params });
    }),

  reset: protectedProcedure.mutation(async ({ ctx }) => {
    await db.delete(userIndicators).where(eq(userIndicators.userId, ctx.user.id));
    return listIndicators(ctx.user.id);
  }),
});
