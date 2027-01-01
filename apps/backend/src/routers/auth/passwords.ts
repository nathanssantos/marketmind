import { z } from 'zod';
import {
  consumePasswordResetToken,
  createPasswordResetToken,
  findUserByEmail,
  invalidateAllUserSessions,
  invalidateOtherUserSessions,
  updateUserPassword,
  validatePasswordResetToken,
  verifyPassword,
} from '../../services/account/auth';
import { sendPasswordResetEmail } from '../../services/account/email';
import {
  checkPasswordResetRateLimit,
  extractRequestMetadata,
  logSecurityEvent,
  recordPasswordResetAttempt,
  SecurityEvent,
} from '../../services/security';
import { getWebSocketService } from '../../services/websocket';
import { protectedProcedure, publicProcedure } from '../../trpc';
import { badRequest, unauthorized } from '../../utils/trpc-errors';
import { passwordPolicySchema } from './password-policy';

export const passwordProcedures = {
  changePassword: protectedProcedure
    .input(z.object({
      currentPassword: z.string(),
      newPassword: passwordPolicySchema,
    }))
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);
      const user = ctx.user;

      const valid = await verifyPassword(user.id, input.currentPassword);
      if (!valid) {
        logSecurityEvent(SecurityEvent.PASSWORD_RESET_FAILURE, user.id, {
          ...metadata,
          reason: 'invalid_current_password',
        });
        throw unauthorized('Current password is incorrect');
      }

      await updateUserPassword(user.id, input.newPassword);
      if (ctx.sessionId) {
        await invalidateOtherUserSessions(user.id, ctx.sessionId);
        getWebSocketService()?.closeSessionsOfUser(user.id, { exceptSessionId: ctx.sessionId });
      }

      logSecurityEvent(SecurityEvent.PASSWORD_RESET_SUCCESS, user.id, {
        ...metadata,
        reason: 'self_service_change',
      });

      return { success: true };
    }),

  requestPasswordReset: publicProcedure
    .input(z.object({ email: z.email() }))
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);

      checkPasswordResetRateLimit(input.email, metadata);

      const user = await findUserByEmail(input.email);

      if (user) {
        const token = await createPasswordResetToken(user.id);
        await sendPasswordResetEmail(user.email, token);
        recordPasswordResetAttempt(input.email, true);
        logSecurityEvent(SecurityEvent.PASSWORD_RESET_REQUEST, user.id, {
          ...metadata,
          email: input.email,
        });
      } else {
        recordPasswordResetAttempt(input.email, false);
      }

      return { success: true };
    }),

  validateResetToken: publicProcedure
    .input(z.object({ token: z.string() }))
    .query(async ({ input }) => {
      const result = await validatePasswordResetToken(input.token);
      return { valid: !!result };
    }),

  resetPassword: publicProcedure
    .input(
      z.object({
        token: z.string(),
        password: passwordPolicySchema,
      })
    )
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);

      const tokenResult = await validatePasswordResetToken(input.token);

      if (!tokenResult) {
        logSecurityEvent(SecurityEvent.PASSWORD_RESET_FAILURE, null, {
          ...metadata,
          reason: 'invalid_or_expired_token',
        });
        throw badRequest('Invalid or expired reset token');
      }

      await updateUserPassword(tokenResult.userId, input.password);
      await consumePasswordResetToken(input.token);
      await invalidateAllUserSessions(tokenResult.userId);
      getWebSocketService()?.closeSessionsOfUser(tokenResult.userId);

      logSecurityEvent(SecurityEvent.PASSWORD_RESET_SUCCESS, tokenResult.userId, metadata);

      return { success: true };
    }),
};
