import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { sessions } from '../../db/schema';
import { invalidateOtherUserSessions, listUserSessions } from '../../services/account/auth';
import { getWebSocketService } from '../../services/websocket';
import { protectedProcedure } from '../../trpc';
import { badRequest, unauthorized } from '../../utils/trpc-errors';

export const sessionProcedures = {
  listSessions: protectedProcedure.query(async ({ ctx }) => {
    const rows = await listUserSessions(ctx.user.id);
    return rows.map((s) => ({
      id: s.id,
      createdAt: s.createdAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      userAgent: s.userAgent,
      ip: s.ip,
      isCurrent: s.id === ctx.sessionId,
    }));
  }),

  revokeSession: protectedProcedure
    .input(z.object({ sessionId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      if (input.sessionId === ctx.sessionId) {
        throw badRequest('Use logout to revoke the current session');
      }
      const [revoked] = await ctx.db
        .delete(sessions)
        .where(and(eq(sessions.id, input.sessionId), eq(sessions.userId, ctx.user.id)))
        .returning({ id: sessions.id });
      if (revoked) getWebSocketService()?.closeSession(revoked.id);
      return { success: true };
    }),

  revokeAllOtherSessions: protectedProcedure.mutation(async ({ ctx }) => {
    if (!ctx.sessionId) throw unauthorized();
    await invalidateOtherUserSessions(ctx.user.id, ctx.sessionId);
    getWebSocketService()?.closeSessionsOfUser(ctx.user.id, { exceptSessionId: ctx.sessionId });
    return { success: true };
  }),
};
