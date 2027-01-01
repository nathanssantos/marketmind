import { z } from 'zod';
import { createEmailVerificationToken, verifyEmailToken } from '../../services/account/auth';
import { sendVerificationEmail } from '../../services/account/email';
import {
  checkEmailVerificationRateLimit,
  extractRequestMetadata,
  logSecurityEvent,
  recordEmailVerificationAttempt,
  SecurityEvent,
} from '../../services/security';
import { protectedProcedure, publicProcedure } from '../../trpc';
import { badRequest } from '../../utils/trpc-errors';

export const emailVerificationProcedures = {
  verifyEmail: publicProcedure
    .input(z.object({ token: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);

      const result = await verifyEmailToken(input.token);

      if (!result) throw badRequest('Invalid or expired verification link');

      logSecurityEvent(SecurityEvent.EMAIL_VERIFICATION_SUCCESS, result.userId, metadata);

      return { success: true };
    }),

  resendVerificationEmail: protectedProcedure.mutation(async ({ ctx }) => {
    const metadata = extractRequestMetadata(ctx.req);
    const user = ctx.user;

    if (user.emailVerified) throw badRequest('Email already verified');

    checkEmailVerificationRateLimit(user.email, metadata);

    const token = await createEmailVerificationToken(user.id);
    await sendVerificationEmail(user.email, token);

    recordEmailVerificationAttempt(user.email, true);
    logSecurityEvent(SecurityEvent.EMAIL_VERIFICATION_SENT, user.id, {
      ...metadata,
      email: user.email,
    });

    return { success: true };
  }),
};
