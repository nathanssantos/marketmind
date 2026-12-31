import { BUILTIN_PATTERNS } from '@marketmind/trading-core';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { userPatterns } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

export const seedDefaultUserPatterns = async (userId: string): Promise<void> => {
  const existing = await db
    .select({ id: userPatterns.id, patternId: userPatterns.patternId, isCustom: userPatterns.isCustom })
    .from(userPatterns)
    .where(eq(userPatterns.userId, userId));

  const existingByPatternId = new Set(existing.map((row) => row.patternId));
  const now = new Date();

  const missing = BUILTIN_PATTERNS.filter((p) => !existingByPatternId.has(p.id));
  if (missing.length === 0) return;

  const rows = missing.map((p) => ({
    id: generateEntityId(),
    userId,
    patternId: p.id,
    label: p.label,
    definition: JSON.stringify(p),
    isCustom: false,
    createdAt: now,
    updatedAt: now,
  }));

  await db.insert(userPatterns).values(rows);
};
