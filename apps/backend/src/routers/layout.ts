import { createHash } from 'node:crypto';
import { TIME_MS } from '@marketmind/types';
import { and, desc, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import { userLayouts, userLayoutsAudit, userLayoutsHistory } from '../db/schema';
import { protectedProcedure, router } from '../trpc';
import { firstRowOf } from '../utils/first-row';
import { notFound, preconditionFailed } from '../utils/trpc-errors';

const HISTORY_RETENTION_DAYS = 30;
const AUDIT_RETENTION_DAYS = 90;
const SOURCE_LENGTH_MAX = 64;
const CLIENT_VERSION_LENGTH_MAX = 20;

const daysAgo = (days: number): Date => new Date(Date.now() - days * TIME_MS.DAY);

const sha256 = (input: string): string => createHash('sha256').update(input).digest('hex');

const DEFAULT_PRESET_IDS_V1 = ['dual', 'quad', 'single'];
const DEFAULT_PRESET_IDS_V2 = ['autotrading', 'scalping', 'trading'];

const isDefaultLayoutData = (raw: string): boolean => {
  try {
    const parsed = JSON.parse(raw) as {
      symbolTabs?: { id?: string; symbol?: string }[];
      layoutPresets?: { id?: string }[];
    };
    const tabs = parsed.symbolTabs ?? [];
    const presets = parsed.layoutPresets ?? [];

    if (presets.length > 0 && presets.every((p) => typeof p.id === 'string' && p.id.startsWith('seed-'))) {
      return tabs.every((t) => t.id === 'default' || (typeof t.id === 'string' && t.id.startsWith('seed-tab-')));
    }

    const [tab] = tabs;
    if (tabs.length !== 1 || tab?.id !== 'default' || tab.symbol !== 'BTCUSDT') return false;
    const presetIds = new Set(presets.map((p) => p.id));
    const matches = (expected: string[]): boolean =>
      presets.length === expected.length && expected.every((id) => presetIds.has(id));
    return matches(DEFAULT_PRESET_IDS_V1) || matches(DEFAULT_PRESET_IDS_V2);
  } catch {
    return false;
  }
};

export const layoutRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => {
    const layout = await ctx.db.query.userLayouts.findFirst({
      where: eq(userLayouts.userId, ctx.user.id),
    });

    if (!layout) return null;

    try {
      const saved: unknown = JSON.parse(layout.data);
      return saved;
    } catch {
      return null;
    }
  }),

  save: protectedProcedure
    .input(z.object({
      data: z.string(),
      source: z.string().max(SOURCE_LENGTH_MAX).optional(),
      clientVersion: z.string().max(CLIENT_VERSION_LENGTH_MAX).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.userLayouts.findFirst({
        where: eq(userLayouts.userId, ctx.user.id),
      });

      if (existing && !isDefaultLayoutData(existing.data) && isDefaultLayoutData(input.data)) {
        throw preconditionFailed(
          'Refusing to overwrite a non-default layout with the default state. This typically indicates a hydration race; reload the app and try again.',
        );
      }

      if (existing) {
        const ageMs = Date.now() - existing.updatedAt.getTime();
        if (ageMs >= TIME_MS.DAY && existing.data !== input.data) {
          await ctx.db.insert(userLayoutsHistory).values({
            userId: ctx.user.id,
            data: existing.data,
          });
          const cutoff = daysAgo(HISTORY_RETENTION_DAYS);
          await ctx.db
            .delete(userLayoutsHistory)
            .where(and(eq(userLayoutsHistory.userId, ctx.user.id), lt(userLayoutsHistory.snapshotAt, cutoff)));
        }
      }

      const rows = await ctx.db
        .insert(userLayouts)
        .values({
          userId: ctx.user.id,
          data: input.data,
        })
        .onConflictDoUpdate({
          target: [userLayouts.userId],
          set: { data: input.data, updatedAt: new Date() },
        })
        .returning();

      await ctx.db.insert(userLayoutsAudit).values({
        userId: ctx.user.id,
        prevDataHash: existing ? sha256(existing.data) : null,
        newDataHash: sha256(input.data),
        source: input.source ?? 'renderer',
        clientVersion: input.clientVersion ?? null,
      });

      const auditCutoff = daysAgo(AUDIT_RETENTION_DAYS);
      await ctx.db
        .delete(userLayoutsAudit)
        .where(and(eq(userLayoutsAudit.userId, ctx.user.id), lt(userLayoutsAudit.ts, auditCutoff)));

      return { success: true, id: firstRowOf(rows).id };
    }),

  listSnapshots: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db
      .select({
        id: userLayoutsHistory.id,
        snapshotAt: userLayoutsHistory.snapshotAt,
      })
      .from(userLayoutsHistory)
      .where(eq(userLayoutsHistory.userId, ctx.user.id))
      .orderBy(desc(userLayoutsHistory.snapshotAt));
    return rows;
  }),

  restoreSnapshot: protectedProcedure
    .input(z.object({ snapshotId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const snapshot = await ctx.db.query.userLayoutsHistory.findFirst({
        where: and(
          eq(userLayoutsHistory.id, input.snapshotId),
          eq(userLayoutsHistory.userId, ctx.user.id),
        ),
      });

      if (!snapshot) throw notFound('Snapshot');

      const existing = await ctx.db.query.userLayouts.findFirst({
        where: eq(userLayouts.userId, ctx.user.id),
      });

      if (existing) {
        await ctx.db.insert(userLayoutsHistory).values({
          userId: ctx.user.id,
          data: existing.data,
        });
      }

      await ctx.db
        .insert(userLayouts)
        .values({ userId: ctx.user.id, data: snapshot.data })
        .onConflictDoUpdate({
          target: [userLayouts.userId],
          set: { data: snapshot.data, updatedAt: new Date() },
        });

      await ctx.db.insert(userLayoutsAudit).values({
        userId: ctx.user.id,
        prevDataHash: existing ? sha256(existing.data) : null,
        newDataHash: sha256(snapshot.data),
        source: 'restore',
      });

      return { success: true };
    }),
});
