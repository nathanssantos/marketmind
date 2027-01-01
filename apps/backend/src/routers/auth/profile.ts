import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { users } from '../../db/schema';
import {
  AVATAR_LIMITS,
  clearUserAvatar,
  getUserAvatar,
  setUserAvatar,
  toggleTwoFactor,
} from '../../services/account/auth';
import { extractRequestMetadata, logSecurityEvent, SecurityEvent } from '../../services/security';
import { protectedProcedure } from '../../trpc';
import { badRequest, payloadTooLarge } from '../../utils/trpc-errors';

const USER_NAME_LENGTH_MAX = 255;
const BYTES_PER_KB = 1024;

export const profileProcedures = {
  updateProfile: protectedProcedure
    .input(z.object({
      name: z.string().max(USER_NAME_LENGTH_MAX).optional(),
      avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const user = ctx.user;
      const updates: { name?: string | null; avatarColor?: string | null; updatedAt: Date } = {
        updatedAt: new Date(),
      };
      if (input.name !== undefined) updates.name = input.name || null;
      if (input.avatarColor !== undefined) updates.avatarColor = input.avatarColor;

      await ctx.db
        .update(users)
        .set(updates)
        .where(eq(users.id, user.id));

      return { success: true };
    }),

  uploadAvatar: protectedProcedure
    .input(z.object({
      data: z.string().min(1),
      mimeType: z.string().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      if (!AVATAR_LIMITS.ALLOWED_MIME_TYPES.includes(input.mimeType as typeof AVATAR_LIMITS.ALLOWED_MIME_TYPES[number])) {
        throw badRequest(`Unsupported image type. Allowed: ${AVATAR_LIMITS.ALLOWED_MIME_TYPES.join(', ')}`);
      }
      if (input.data.length > AVATAR_LIMITS.MAX_DATA_BYTES) {
        throw payloadTooLarge(
          `Avatar exceeds maximum size of ${Math.round(AVATAR_LIMITS.MAX_DATA_BYTES / BYTES_PER_KB)}KB`,
        );
      }

      await setUserAvatar(ctx.user.id, input.data, input.mimeType);
      return { success: true };
    }),

  deleteAvatar: protectedProcedure.mutation(async ({ ctx }) => {
    await clearUserAvatar(ctx.user.id);
    return { success: true };
  }),

  getAvatar: protectedProcedure.query(async ({ ctx }) => {
    return await getUserAvatar(ctx.user.id);
  }),

  toggleTwoFactor: protectedProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      const metadata = extractRequestMetadata(ctx.req);
      const user = ctx.user;

      if (input.enabled && !user.emailVerified) {
        throw badRequest('Email must be verified before enabling two-factor authentication');
      }

      await toggleTwoFactor(user.id, input.enabled);

      logSecurityEvent(SecurityEvent.TWO_FACTOR_TOGGLED, user.id, {
        ...metadata,
        reason: input.enabled ? 'enabled' : 'disabled',
      });

      return { success: true, enabled: input.enabled };
    }),
};
