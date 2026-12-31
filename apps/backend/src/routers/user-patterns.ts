import {
  PatternParseError,
  parsePatternExpression,
  type PatternDefinition,
} from '@marketmind/trading-core';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { userPatterns } from '../db/schema';
import { seedDefaultUserPatterns } from '../services/account/user-patterns';
import { protectedProcedure, router } from '../trpc';
import { generateEntityId } from '../utils/id';
import { badRequest, internalServerError, notFound } from '../utils/trpc-errors';

const PATTERN_CATEGORIES = ['reversal-single', 'reversal-multi', 'continuation', 'indecision'] as const;
const PATTERN_SENTIMENTS = ['bullish', 'bearish', 'neutral'] as const;

const MAX_KEY_LENGTH = 64;
const MAX_LABEL_LENGTH = 120;
const MAX_BARS = 5;

const definitionSchema = z.object({
  id: z.string().min(1).max(MAX_KEY_LENGTH).regex(/^[a-z0-9-]+$/, 'id must be kebab-case'),
  label: z.string().min(1).max(MAX_LABEL_LENGTH),
  category: z.enum(PATTERN_CATEGORIES),
  sentiment: z.enum(PATTERN_SENTIMENTS),
  bars: z.number().int().min(1).max(MAX_BARS),
  params: z.array(
    z.object({
      key: z.string().min(1).max(MAX_KEY_LENGTH),
      label: z.string().min(1).max(MAX_LABEL_LENGTH),
      type: z.literal('number'),
      default: z.number(),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().optional(),
      description: z.string().optional(),
    }),
  ),
  constraints: z.array(z.string().min(1)).min(1),
  description: z.string().optional(),
});

const validateConstraints = (def: z.infer<typeof definitionSchema>): void => {
  for (const constraint of def.constraints) {
    try {
      parsePatternExpression(constraint);
    } catch (error) {
      const reason = error instanceof PatternParseError ? error.message : 'Invalid expression';
      throw badRequest(`Invalid constraint "${constraint}": ${reason}`);
    }
  }
};

type PatternRow = typeof userPatterns.$inferSelect;
type PatternColumns = Pick<PatternRow, 'patternId' | 'label' | 'definition'>;
type SavedPattern = Omit<PatternRow, 'userId' | 'definition'> & { definition: PatternDefinition };

const columnsOf = (definition: z.infer<typeof definitionSchema>): PatternColumns => ({
  patternId: definition.id,
  label: definition.label,
  definition: JSON.stringify(definition),
});

const parseDefinition = ({ patternId, label, definition }: PatternRow): PatternDefinition => {
  try {
    return JSON.parse(definition) as PatternDefinition;
  } catch {
    return { id: patternId, label, category: 'indecision', sentiment: 'neutral', bars: 1, params: [], constraints: ['1 = 1'] };
  }
};

const parseRow = (row: PatternRow): SavedPattern => ({
  id: row.id,
  patternId: row.patternId,
  label: row.label,
  definition: parseDefinition(row),
  isCustom: row.isCustom,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const listPatterns = async (userId: string): Promise<SavedPattern[]> => {
  await seedDefaultUserPatterns(userId);
  const rows = await db
    .select()
    .from(userPatterns)
    .where(eq(userPatterns.userId, userId))
    .orderBy(asc(userPatterns.createdAt));
  return rows.map(parseRow);
};

const insertCustomPattern = async (userId: string, columns: PatternColumns): Promise<SavedPattern> => {
  const now = new Date();
  const [row] = await db
    .insert(userPatterns)
    .values({ ...columns, id: generateEntityId(), userId, isCustom: true, createdAt: now, updatedAt: now })
    .returning();
  if (!row) throw internalServerError('Pattern was not saved');
  return parseRow(row);
};

export const userPatternsRouter = router({
  list: protectedProcedure.query(({ ctx }) => listPatterns(ctx.user.id)),

  create: protectedProcedure
    .input(z.object({ definition: definitionSchema }))
    .mutation(({ ctx, input }) => {
      validateConstraints(input.definition);
      return insertCustomPattern(ctx.user.id, columnsOf(input.definition));
    }),

  update: protectedProcedure
    .input(z.object({ id: z.string(), definition: definitionSchema }))
    .mutation(async ({ ctx, input }) => {
      validateConstraints(input.definition);
      const [row] = await db
        .update(userPatterns)
        .set({ ...columnsOf(input.definition), updatedAt: new Date() })
        .where(and(eq(userPatterns.id, input.id), eq(userPatterns.userId, ctx.user.id)))
        .returning();
      if (!row) throw notFound('Pattern');
      return parseRow(row);
    }),

  duplicate: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const [source] = await db
        .select()
        .from(userPatterns)
        .where(and(eq(userPatterns.id, input.id), eq(userPatterns.userId, ctx.user.id)))
        .limit(1);
      if (!source) throw notFound('Pattern');
      return insertCustomPattern(ctx.user.id, {
        patternId: `${source.patternId}-copy`,
        label: `${source.label} (copy)`,
        definition: source.definition,
      });
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const [row] = await db
        .delete(userPatterns)
        .where(and(
          eq(userPatterns.id, input.id),
          eq(userPatterns.userId, ctx.user.id),
          eq(userPatterns.isCustom, true),
        ))
        .returning({ id: userPatterns.id });
      if (!row) throw notFound('Pattern (or pattern is a built-in and cannot be deleted)');
      return { id: row.id };
    }),

  reset: protectedProcedure.mutation(async ({ ctx }) => {
    await db.delete(userPatterns).where(eq(userPatterns.userId, ctx.user.id));
    return listPatterns(ctx.user.id);
  }),
});
