import { beforeEach, describe, expect, it, vi } from 'vitest';

const mutate = vi.hoisted(() => vi.fn<(path: string, input: unknown) => Promise<unknown>>());

vi.mock('@marketmind/agent-kit/trpc', () => ({ createTrpcClient: () => ({ mutate }) }));

import { audited } from '../audit.js';

const CALL = { walletId: 'w1', idempotencyKey: 'k1' };

describe('audited', () => {
  beforeEach(() => {
    mutate.mockReset().mockResolvedValue(null);
  });

  it('records what was asked and answered', async () => {
    await expect(audited('trading.place_order', CALL, () => Promise.resolve({ orderId: 7 }))).resolves.toEqual({ orderId: 7 });

    expect(mutate).toHaveBeenCalledWith(
      'mcp.recordAudit',
      expect.objectContaining({
        ...CALL,
        tool: 'trading.place_order',
        status: 'success',
        inputJson: JSON.stringify(CALL),
        resultJson: '{"orderId":7}',
      }),
    );
  });

  it('records a failure and still fails', async () => {
    await expect(audited('trading.place_order', CALL, () => Promise.reject(new Error('no balance')))).rejects.toThrow('no balance');

    expect(mutate).toHaveBeenCalledWith('mcp.recordAudit', expect.objectContaining({ status: 'failure', errorMessage: 'no balance' }));
  });

  it('answers even when the audit row cannot be written', async () => {
    const warning = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    mutate.mockRejectedValue(new Error('offline'));

    await expect(audited('trading.list_orders', { walletId: 'w1' }, () => Promise.resolve([]))).resolves.toEqual([]);
    await vi.waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining('offline')));
  });
});
