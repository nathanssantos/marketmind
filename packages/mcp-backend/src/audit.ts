import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_AUDIT_ROWS = 50;
export const MOST_AUDIT_ROWS = 500;

export const auditLogPath = process.env.MM_MCP_AUDIT_LOG_PATH ?? path.resolve('apps/backend/logs/mcp-audit.jsonl');

interface AuditEntry {
  ts: string;
  event: string;
  tool?: string;
  args?: unknown;
  result?: 'ok' | 'error';
  durationMs?: number;
  message?: string;
}

export interface AuditQuery {
  event?: string;
  since?: string;
  limit?: number;
}

export const writeAudit = async (entry: Omit<AuditEntry, 'ts'>): Promise<void> => {
  await mkdir(path.dirname(auditLogPath), { recursive: true });
  await appendFile(auditLogPath, `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`, 'utf8');
};

interface AuditedCall {
  event: string;
  tool: string;
  args: unknown;
}

export const audited = async <Result>(call: AuditedCall, run: () => Promise<Result>): Promise<Result> => {
  const startedAt = Date.now();
  const result = await run();
  await writeAudit({ ...call, result: 'ok', durationMs: Date.now() - startedAt });
  return result;
};

const parseEntry = (line: string): AuditEntry | null => {
  try {
    return JSON.parse(line) as AuditEntry;
  } catch {
    return null;
  }
};

export const tailAudit = async ({ event, since, limit = DEFAULT_AUDIT_ROWS }: AuditQuery): Promise<AuditEntry[]> => {
  const text = await readFile(auditLogPath, 'utf8').catch(() => '');
  const earliest = since ? new Date(since).toISOString() : '';
  return text
    .split('\n')
    .map(parseEntry)
    .filter((entry) => entry !== null)
    .filter((entry) => (!event || entry.event === event) && entry.ts >= earliest)
    .slice(-limit);
};
