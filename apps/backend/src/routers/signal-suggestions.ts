import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { signalSuggestions } from '../db/schema';
import { autoTradingScheduler } from '../services/auto-trading/auto-trading-scheduler';
import { protectedProcedure, router } from '../trpc';
import { badRequest, conflict, notFound } from '../utils/trpc-errors';

type Suggestion = typeof signalSuggestions.$inferSelect;

const DEFAULT_LIST_LIMIT = 50;
const MIN_POSITION_SIZE_PERCENT = 0.1;

const setStatus = async (id: string, status: Suggestion['status']): Promise<void> => {
  await db.update(signalSuggestions).set({ status, updatedAt: new Date() }).where(eq(signalSuggestions.id, id));
};

const findPendingSuggestion = async (id: string, userId: string): Promise<Suggestion> => {
  const [suggestion] = await db
    .select()
    .from(signalSuggestions)
    .where(and(eq(signalSuggestions.id, id), eq(signalSuggestions.userId, userId)))
    .limit(1);
  if (!suggestion) throw notFound('Suggestion');
  if (suggestion.status !== 'pending') throw badRequest(`Suggestion is already ${suggestion.status}`);
  return suggestion;
};

export const signalSuggestionsRouter = router({
  list: protectedProcedure
    .input(z.object({
      walletId: z.string(),
      status: z.enum(['pending', 'accepted', 'rejected', 'expired']).optional(),
      limit: z.number().min(1).max(100).optional(),
    }))
    .query(({ ctx, input }) => {
      return db
        .select()
        .from(signalSuggestions)
        .where(and(
          eq(signalSuggestions.userId, ctx.user.id),
          eq(signalSuggestions.walletId, input.walletId),
          input.status && eq(signalSuggestions.status, input.status),
        ))
        .orderBy(desc(signalSuggestions.createdAt))
        .limit(input.limit ?? DEFAULT_LIST_LIMIT);
    }),

  accept: protectedProcedure
    .input(z.object({
      id: z.string(),
      positionSizePercent: z.number().min(MIN_POSITION_SIZE_PERCENT).max(100).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const suggestion = await findPendingSuggestion(input.id, ctx.user.id);

      if (suggestion.expiresAt && suggestion.expiresAt < new Date()) {
        await setStatus(suggestion.id, 'expired');
        throw badRequest('Suggestion has expired');
      }

      const { id } = suggestion;
      const positionSizePercent = input.positionSizePercent?.toString() ?? suggestion.positionSizePercent;
      const [claimed] = await db
        .update(signalSuggestions)
        .set({ status: 'accepted', positionSizePercent, updatedAt: new Date() })
        .where(and(eq(signalSuggestions.id, id), eq(signalSuggestions.status, 'pending')))
        .returning();
      if (!claimed) throw badRequest('Suggestion is already accepted');

      const { executionId, refusal } = await autoTradingScheduler
        .openSuggestedTrade({ suggestion: claimed, positionSizePercent: positionSizePercent ?? undefined })
        .catch(async (error: unknown) => {
          await setStatus(id, 'pending');
          throw error;
        });
      if (!executionId) {
        await setStatus(id, 'pending');
        throw conflict(refusal ?? 'The trade was not opened');
      }

      const [opened] = await db
        .update(signalSuggestions)
        .set({ tradeExecutionId: executionId, updatedAt: new Date() })
        .where(eq(signalSuggestions.id, id))
        .returning();
      return opened ?? claimed;
    }),

  reject: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { id } = await findPendingSuggestion(input.id, ctx.user.id);
      await setStatus(id, 'rejected');
      return { success: true };
    }),
});
