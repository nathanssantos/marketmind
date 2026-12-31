#!/usr/bin/env node
import { defineTool, serveTools } from '@marketmind/agent-kit';
import { createTrpcClient, type TrpcClient } from '@marketmind/agent-kit/trpc';
import { z } from 'zod';
import { audited, auditLogPath, DEFAULT_AUDIT_ROWS, MOST_AUDIT_ROWS, tailAudit, writeAudit } from './audit.js';
import { closePool, DEFAULT_ROWS, isDatabaseReachable, MOST_ROWS, queryTable, READABLE_TABLES, runReadOnly } from './db.js';

const AUDITED_SQL_LENGTH = 200;

const trpc: Omit<TrpcClient, 'mutate'> = createTrpcClient();

const tableTools = Object.entries(READABLE_TABLES).map(([id, table]) =>
  defineTool({
    name: `db.query.${id}`,
    description: `Read rows from the \`${table}\` table. Read-only.`,
    input: {
      where: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
        .optional()
        .describe('Equality filters keyed by column name.'),
      since: z.string().optional().describe('ISO date — applied to created_at unless `sinceColumn` is given.'),
      sinceColumn: z.string().optional(),
      limit: z.number().int().min(1).max(MOST_ROWS).default(DEFAULT_ROWS),
      orderBy: z.string().optional().describe('Single column. Suffix " asc" or " desc" (default desc).'),
    },
    run: (query) => audited({ event: 'db.query', tool: `db.query.${id}`, args: query }, () => queryTable(table, query)),
  }),
);

const tools = [
  ...tableTools,
  defineTool({
    name: 'db.exec',
    description: 'Run an arbitrary SELECT/CTE statement. Multi-statement, INSERT/UPDATE/DELETE/DDL, SET, NOTIFY, COPY, etc. are all rejected.',
    input: { sql: z.string().min(1) },
    run: ({ sql }) => audited({ event: 'db.exec', tool: 'db.exec', args: { sql: sql.slice(0, AUDITED_SQL_LENGTH) } }, () => runReadOnly(sql)),
  }),
  defineTool({
    name: 'trpc.call',
    description: 'Run a tRPC query on the running backend (uses MM_MCP_SESSION_COOKIE for auth). Mutations are refused.',
    input: { path: z.string().describe('Dotted procedure path, e.g. `wallet.list`.'), input: z.unknown().optional() },
    run: ({ path, input }) => audited({ event: 'trpc.call', tool: 'trpc.call', args: { path } }, () => trpc.query(path, input)),
  }),
  defineTool({
    name: 'audit.tail',
    description: 'Read the latest entries of the MCP audit log, oldest first.',
    input: {
      event: z.string().optional(),
      since: z.string().optional().describe('ISO date.'),
      limit: z.number().int().min(1).max(MOST_AUDIT_ROWS).default(DEFAULT_AUDIT_ROWS),
    },
    run: tailAudit,
  }),
  defineTool({
    name: 'health.check',
    description: 'Check DB + tRPC connectivity. Returns per-component status.',
    input: {},
    run: async () => {
      const [isReachable, trpcHealth] = await Promise.all([isDatabaseReachable(), trpc.health()]);
      return { db: { ok: isReachable }, trpc: trpcHealth, auditLog: auditLogPath };
    },
  }),
];

await serveTools({
  name: '@marketmind/mcp-backend',
  version: '1.0.0',
  tools,
  health: async () => ({ baseUrl: await trpc.baseUrl() }),
  onToolError: async (tool, message) => {
    await writeAudit({ event: 'error', tool, message, result: 'error' }).catch(() => undefined);
  },
  onShutdown: closePool,
});
