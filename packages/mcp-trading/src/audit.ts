import { callProcedure } from './trpc.js';

type AuditStatus = 'success' | 'failure' | 'denied' | 'rate_limited';

export const assertWriteAllowed = async (walletId: string, tool: string): Promise<void> => {
  await callProcedure('mcp.assertWriteAllowed', { walletId, tool });
};

export interface AuditOptions {
  walletId?: string | null;
  inputJson?: string | null;
  resultJson?: string | null;
  errorMessage?: string | null;
  idempotencyKey?: string | null;
  durationMs?: number | null;
}

export const audited = async <T>(
  tool: string,
  options: AuditOptions,
  fn: () => Promise<T>,
): Promise<T> => {
  const started = Date.now();
  try {
    const result = await fn();
    void recordAuditSafe({
      tool,
      status: 'success',
      walletId: options.walletId ?? null,
      inputJson: options.inputJson ?? null,
      resultJson: typeof result === 'string' ? result : (() => {
        try { return JSON.stringify(result); } catch { return null; }
      })(),
      idempotencyKey: options.idempotencyKey ?? null,
      durationMs: Date.now() - started,
    });
    return result;
  } catch (err) {
    void recordAuditSafe({
      tool,
      status: 'failure',
      walletId: options.walletId ?? null,
      inputJson: options.inputJson ?? null,
      errorMessage: err instanceof Error ? err.message : String(err),
      idempotencyKey: options.idempotencyKey ?? null,
      durationMs: Date.now() - started,
    });
    throw err;
  }
};

interface RecordAuditPayload {
  tool: string;
  status: AuditStatus;
  walletId: string | null;
  inputJson: string | null;
  resultJson?: string | null;
  errorMessage?: string | null;
  idempotencyKey: string | null;
  durationMs: number;
}

const recordAuditSafe = async (payload: RecordAuditPayload): Promise<void> => {
  try {
    await callProcedure('mcp.recordAudit', payload);
  } catch (err) {
    process.stderr.write(`[mcp-trading] failed to write audit row: ${err instanceof Error ? err.message : String(err)}\n`);
  }
};
