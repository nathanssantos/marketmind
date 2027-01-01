import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import type { FastifyInstance } from 'fastify';
import { logger } from '../logging/logger';
import { createContext } from '../trpc/context';
import { appRouter } from '../trpc/router';

const EXPECTED_REFUSALS: ReadonlySet<string | undefined> = new Set([
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'BAD_REQUEST',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'PAYLOAD_TOO_LARGE',
  'METHOD_NOT_SUPPORTED',
  'TIMEOUT',
  'UNPROCESSABLE_CONTENT',
  'TOO_MANY_REQUESTS',
  'CLIENT_CLOSED_REQUEST',
  'SERVICE_UNAVAILABLE',
]);

export const registerTrpc = async (fastify: FastifyInstance): Promise<void> => {
  await fastify.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext,
      onError({ path, error }: { path?: string; error: unknown }) {
        const code = (error as { code?: string } | null)?.code;
        if (EXPECTED_REFUSALS.has(code)) logger.trace({ path, code }, 'tRPC client error');
        else fastify.log.error({ path, error }, 'tRPC error');
      },
    },
  });
};
