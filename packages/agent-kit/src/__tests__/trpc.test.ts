import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTrpcClient } from '../trpc.js';

const BASE_URL = 'http://backend.test/trpc';

const answerWith = (body: string, status = 200) => {
  const fetchMock = vi.fn((_url: string, _request?: RequestInit) => Promise.resolve(new Response(body, { status })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('createTrpcClient', () => {
  beforeEach(() => {
    vi.stubEnv('MM_MCP_TRPC_URL', BASE_URL);
    vi.stubEnv('MM_MCP_SESSION_COOKIE', 'session=abc');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads with GET, because the server refuses a query sent by POST', async () => {
    const fetchMock = answerWith('{"result":{"data":{"id":"w1"}}}');

    await expect(createTrpcClient().query('wallet.getById', { id: 'w1' })).resolves.toEqual({ id: 'w1' });

    const [url, request] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE_URL}/wallet.getById?input=%7B%22id%22%3A%22w1%22%7D`);
    expect(request?.method).toBeUndefined();
    expect(request?.headers).toMatchObject({ cookie: 'session=abc' });
  });

  it('writes with POST', async () => {
    const fetchMock = answerWith('{"result":{"data":null}}');

    await createTrpcClient().mutate('mcp.recordAudit', { tool: 'x' });

    expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/mcp.recordAudit`, expect.objectContaining({ method: 'POST', body: '{"tool":"x"}' }));
  });

  it('fails with the message of the server', async () => {
    answerWith('{"error":{"message":"FORBIDDEN"}}', 403);

    await expect(createTrpcClient().query('wallet.list')).rejects.toThrow('tRPC wallet.list: FORBIDDEN');
  });

  it('fails with an excerpt when the answer is not JSON', async () => {
    answerWith('<html>', 502);

    await expect(createTrpcClient().query('wallet.list')).rejects.toThrow('non-JSON response (502): <html>');
  });

  it.each(['../secrets', 'wallet/list', ''])('refuses the path %j before any request', async (path) => {
    const fetchMock = answerWith('{}');

    await expect(createTrpcClient().query(path)).rejects.toThrow('invalid tRPC path');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('finds the backend by its health answer when no address is configured', async () => {
    vi.stubEnv('MM_MCP_TRPC_URL', '');
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(Response.json({ service: url.includes(':3004/') ? 'marketmind-backend' : 'another-app' })),
    );

    await expect(createTrpcClient().baseUrl()).resolves.toBe('http://localhost:3004/trpc');
  });
});
