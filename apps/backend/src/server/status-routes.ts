import type { FastifyInstance } from 'fastify';
import { APP_VERSION } from '../constants/app-version';
import { BACKEND_HEALTH_SERVICE } from './runtime-file';

export const registerStatusRoutes = (fastify: FastifyInstance): void => {
  fastify.get('/health', () => ({
    status: 'ok',
    service: BACKEND_HEALTH_SERVICE,
    timestamp: new Date().toISOString(),
    version: APP_VERSION,
  }));

  fastify.get('/ready', () => ({
    ready: true,
    timestamp: new Date().toISOString(),
  }));
};

export const registerApiDescription = (fastify: FastifyInstance): void => {
  fastify.get('/', () => ({
    name: 'MarketMind API',
    version: APP_VERSION,
    endpoints: {
      health: '/health',
      ready: '/ready',
      trpc: '/trpc',
    },
  }));
};
