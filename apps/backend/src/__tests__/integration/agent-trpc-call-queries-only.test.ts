import cookie from '@fastify/cookie';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { positions } from '../../db/schema';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { createAuthenticatedUser, createTestWallet } from '../helpers/test-fixtures';

const exchangeOrders = vi.hoisted(() => [] as unknown[]);

vi.mock('../../exchange', async () => {
  const client = {
    submitOrder: async (order: unknown) => {
      exchangeOrders.push(order);
      return { orderId: '9001', status: 'FILLED', avgPrice: '50500', price: '0', executedQty: '0.01' };
    },
  };
  return {
    ...(await vi.importActual<typeof import('../../exchange')>('../../exchange')),
    getFuturesClient: () => client,
    getSpotClient: () => client,
  };
});

import { createContext } from '../../trpc/context';
import { appRouter } from '../../trpc/router';

const LOOPBACK_HOST = '127.0.0.1';
const AGENT_BRIDGE_MODULE = new URL('../../../../../packages/agent-kit/src/trpc.ts', import.meta.url).href;

type RunQuery = (path: string, input: unknown) => Promise<unknown>;

describe('trpc.call of the agent bridge against the real tRPC server', () => {
  let server: FastifyInstance;
  let runQuery: RunQuery;
  let walletId: string;
  let livePositionId: string;

  beforeAll(async () => {
    await setupTestDatabase();
    await cleanupTables();
    const { user, session } = await createAuthenticatedUser();
    const wallet = await createTestWallet({
      userId: user.id,
      walletType: 'live',
      apiKey: 'encrypted-api-key',
      apiSecret: 'encrypted-api-secret',
    });
    walletId = wallet.id;
    const position = await createAuthenticatedCaller(user, session).trading.createPosition({
      walletId,
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: '50000',
      entryQty: '0.01',
    });
    livePositionId = position.id;

    server = Fastify();
    await server.register(cookie);
    await server.register(fastifyTRPCPlugin, { prefix: '/trpc', trpcOptions: { router: appRouter, createContext } });
    const address = await server.listen({ port: 0, host: LOOPBACK_HOST });

    vi.stubEnv('MM_MCP_TRPC_URL', `${address}/trpc`);
    vi.stubEnv('MM_MCP_SESSION_COOKIE', `session=${session.id}`);
    const { createTrpcClient } = (await import(AGENT_BRIDGE_MODULE)) as { createTrpcClient: () => { query: RunQuery } };
    ({ query: runQuery } = createTrpcClient());
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await server?.close();
    await cleanupTables();
    await teardownTestDatabase();
  });

  it('refuses to close a live position, because that is a mutation', async () => {
    await expect(runQuery('trading.closePosition', { id: livePositionId })).rejects.toThrow(
      /Unsupported GET-request to mutation procedure/,
    );

    expect(exchangeOrders).toEqual([]);
    const [position] = await getTestDatabase().select().from(positions).where(eq(positions.id, livePositionId));
    expect(position?.status).toBe('open');
  });

  it('answers a query with its input', async () => {
    await expect(runQuery('wallet.getById', { id: walletId })).resolves.toMatchObject({ id: walletId });
  });

  it('answers a query without an input', async () => {
    await expect(runQuery('wallet.list', undefined)).resolves.toMatchObject([{ id: walletId }]);
  });
});
