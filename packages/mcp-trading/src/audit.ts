import { messageOf } from '@marketmind/agent-kit';
import { createTrpcClient } from '@marketmind/agent-kit/trpc';

export const trpc = createTrpcClient();

interface AuditRow {
  tool: string;
  status: 'success' | 'failure';
  walletId: string;
  inputJson: string;
  resultJson?: string;
  errorMessage?: string;
  idempotencyKey?: string;
  durationMs: number;
}

const recordAudit = async (row: AuditRow): Promise<void> => {
  try {
    await trpc.mutate('mcp.recordAudit', row);
  } catch (error) {
    process.stderr.write(`[mcp-trading] failed to write audit row: ${messageOf(error)}\n`);
  }
};

export interface WalletCall {
  walletId: string;
  idempotencyKey?: string;
}

export const audited = async (tool: string, input: WalletCall, run: () => Promise<unknown>): Promise<unknown> => {
  const startedAt = Date.now();
  const describe = (): Pick<AuditRow, 'tool' | 'walletId' | 'inputJson' | 'idempotencyKey' | 'durationMs'> => ({
    tool,
    walletId: input.walletId,
    inputJson: JSON.stringify(input),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    durationMs: Date.now() - startedAt,
  });
  try {
    const result = await run();
    void recordAudit({ ...describe(), status: 'success', resultJson: JSON.stringify(result) });
    return result;
  } catch (error) {
    void recordAudit({ ...describe(), status: 'failure', errorMessage: messageOf(error) });
    throw error;
  }
};
