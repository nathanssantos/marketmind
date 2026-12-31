import { verify } from '@node-rs/argon2';
import { validatePassword } from '@marketmind/utils';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { users } from '../../db/schema';
import {
  createEmailVerificationToken,
  createTwoFactorCode,
  createUser,
  findUserByEmail,
  invalidateSession,
  validateSession,
  validateTwoFactorCode,
} from '../../services/account/auth';
import { sendTwoFactorCode, sendVerificationEmail } from '../../services/account/email';
import { seedDefaultTradingProfile, seedDefaultUserIndicators } from '../../services/account/user-indicators';
import { seedDefaultUserPatterns } from '../../services/account/user-patterns';
import {
  checkLoginRateLimit,
  checkRegisterRateLimit,
  checkTwoFactorRateLimit,
  extractRequestMetadata,
  logSecurityEvent,
  recordLoginAttempt,
  recordRegisterAttempt,
  recordTwoFactorAttempt,
  SecurityEvent,
} from '../../services/security';
import { getWebSocketService } from '../../services/websocket';
import { publicProcedure } from '../../trpc';
import { conflict, notFound, unauthorized } from '../../utils/trpc-errors';
import { passwordPolicySchema } from './password-policy';
import { clearSessionCookie, openSession } from './session-cookie';

const TWO_FACTOR_CODE_LENGTH = 6;

export const signInProcedures = {
  register: publicProcedure
    .input(
      z.object({
        email: z.email(),
        password: passwordPolicySchema,
      })
    )
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);
      const { ip } = metadata;

      checkRegisterRateLimit(ip, metadata);

      const existingUser = await findUserByEmail(input.email);

      if (existingUser) {
        recordRegisterAttempt(ip, false);
        logSecurityEvent(SecurityEvent.REGISTER_FAILURE, null, {
          ...metadata,
          email: input.email,
          reason: 'email_already_registered',
        });
        throw conflict('Email already registered');
      }

      const userId = await createUser(input.email, input.password);
      await seedDefaultUserIndicators(userId);
      await seedDefaultUserPatterns(userId);
      await seedDefaultTradingProfile(userId);

      const verificationToken = await createEmailVerificationToken(userId);
      await sendVerificationEmail(input.email, verificationToken);
      const { sessionId, expiresAt } = await openSession(ctx.res, { userId, rememberMe: true, metadata });

      recordRegisterAttempt(ip, true);
      logSecurityEvent(SecurityEvent.REGISTER_SUCCESS, userId, {
        ...metadata,
        email: input.email,
      });
      logSecurityEvent(SecurityEvent.EMAIL_VERIFICATION_SENT, userId, {
        ...metadata,
        email: input.email,
      });

      return {
        userId,
        sessionId,
        expiresAt,
      };
    }),

  login: publicProcedure
    .input(
      z.object({
        email: z.email(),
        password: z.string(),
        rememberMe: z.boolean().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);
      const { ip } = metadata;

      checkLoginRateLimit(ip, input.email, metadata);

      const user = await findUserByEmail(input.email);

      if (!user) {
        recordLoginAttempt(ip, input.email, false);
        logSecurityEvent(SecurityEvent.LOGIN_FAILURE, null, {
          ...metadata,
          email: input.email,
          reason: 'user_not_found',
        });
        throw unauthorized('Invalid credentials');
      }

      const validPassword = await verify(user.passwordHash, input.password);

      if (!validPassword) {
        recordLoginAttempt(ip, input.email, false);
        logSecurityEvent(SecurityEvent.LOGIN_FAILURE, user.id, {
          ...metadata,
          email: input.email,
          reason: 'invalid_password',
        });
        throw unauthorized('Invalid credentials');
      }

      recordLoginAttempt(ip, input.email, true);

      if (user.twoFactorEnabled) {
        const code = await createTwoFactorCode(user.id);
        await sendTwoFactorCode(user.email, code);

        logSecurityEvent(SecurityEvent.TWO_FACTOR_SENT, user.id, {
          ...metadata,
          email: input.email,
        });

        return {
          requiresTwoFactor: true as const,
          userId: user.id,
        };
      }

      const { sessionId, expiresAt } = await openSession(ctx.res, { userId: user.id, rememberMe: input.rememberMe, metadata });

      logSecurityEvent(SecurityEvent.LOGIN_SUCCESS, user.id, {
        ...metadata,
        email: input.email,
      });

      return {
        requiresTwoFactor: false as const,
        userId: user.id,
        sessionId,
        expiresAt,
        passwordPolicyViolated: !validatePassword(input.password).valid,
      };
    }),

  verifyTwoFactor: publicProcedure
    .input(
      z.object({
        userId: z.string(),
        code: z.string().length(TWO_FACTOR_CODE_LENGTH),
        rememberMe: z.boolean().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);

      checkTwoFactorRateLimit(input.userId, metadata);

      const valid = await validateTwoFactorCode(input.userId, input.code);

      if (!valid) {
        recordTwoFactorAttempt(input.userId, false);
        logSecurityEvent(SecurityEvent.TWO_FACTOR_FAILURE, input.userId, {
          ...metadata,
          reason: 'invalid_code',
        });
        throw unauthorized('Invalid or expired code');
      }

      recordTwoFactorAttempt(input.userId, true);
      const { sessionId, expiresAt } = await openSession(ctx.res, { userId: input.userId, rememberMe: input.rememberMe, metadata });

      logSecurityEvent(SecurityEvent.TWO_FACTOR_SUCCESS, input.userId, metadata);
      logSecurityEvent(SecurityEvent.LOGIN_SUCCESS, input.userId, metadata);

      return { userId: input.userId, sessionId, expiresAt };
    }),

  resendTwoFactorCode: publicProcedure
    .input(z.object({ userId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);

      checkTwoFactorRateLimit(input.userId, metadata);

      const [user] = await ctx.db
        .select()
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);

      if (!user) throw notFound('User');

      const code = await createTwoFactorCode(user.id);
      await sendTwoFactorCode(user.email, code);

      logSecurityEvent(SecurityEvent.TWO_FACTOR_SENT, user.id, metadata);

      return { success: true };
    }),

  logout: publicProcedure.mutation(async ({ ctx }) => {
    if (!ctx.sessionId) throw unauthorized('Not authenticated');

    const metadata = extractRequestMetadata(ctx.req);
    const userId = ctx.user?.id ?? null;

    await invalidateSession(ctx.sessionId);
    getWebSocketService()?.closeSession(ctx.sessionId);

    logSecurityEvent(SecurityEvent.LOGOUT, userId, metadata);

    clearSessionCookie(ctx.res);

    return { success: true };
  }),

  me: publicProcedure.query(async ({ ctx }) => {
    if (!ctx.sessionId) return null;

    const result = await validateSession(ctx.sessionId);
    if (!result) return null;

    return {
      id: result.user.id,
      email: result.user.email,
      name: result.user.name,
      emailVerified: result.user.emailVerified,
      twoFactorEnabled: result.user.twoFactorEnabled,
      avatarColor: result.user.avatarColor,
      hasAvatar: !!result.user.avatarData,
      createdAt: result.user.createdAt.toISOString(),
    };
  }),
};
