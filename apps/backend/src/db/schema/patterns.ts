import { boolean, index, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { users } from './auth';

export const userPatterns = pgTable(
  'user_patterns',
  {
    id: varchar({ length: 255 }).primaryKey(),
    userId: varchar('user_id', { length: 255 })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    patternId: varchar('pattern_id', { length: 64 }).notNull(),
    label: varchar({ length: 120 }).notNull(),
    definition: text().notNull(),
    isCustom: boolean('is_custom').default(false).notNull(),
    createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index('user_patterns_user_id_idx').on(t.userId),
  }),
);

export type UserPattern = typeof userPatterns.$inferSelect;
export type NewUserPattern = typeof userPatterns.$inferInsert;
