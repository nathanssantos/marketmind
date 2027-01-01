import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { env } from '../env';
import { RENDERER_CONNECT_SRC } from './renderer-static';

const LOOPBACK = '127.0.0.1';
const LOOPBACK_ADDRESSES = [LOOPBACK, '::1', `::ffff:${LOOPBACK}`];
const TOO_MANY_REQUESTS_STATUS = 429;
const TOO_MANY_REQUESTS_RPC_CODE = -32004;
const LOCAL_ORIGIN = /^http:\/\/localhost:\d+$/;

const isAllowedOrigin = (origin: string | undefined): boolean => {
  if (!origin) return true;
  return env.NODE_ENV === 'development' ? LOCAL_ORIGIN.test(origin) : origin === env.CORS_ORIGIN;
};

export const registerHttpPlugins = async (fastify: FastifyInstance): Promise<void> => {
  const servesRenderer = env.MM_RENDERER_DIR !== undefined;

  await fastify.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        fontSrc: ["'self'", 'data:'],
        workerSrc: ["'self'", 'blob:'],
        ...(servesRenderer ? { connectSrc: RENDERER_CONNECT_SRC } : {}),
      },
    },
    crossOriginEmbedderPolicy: env.NODE_ENV === 'production' && !servesRenderer,
  });

  await fastify.register(rateLimit, {
    max: parseInt(process.env['RATE_LIMIT_MAX'] ?? '1000', 10),
    timeWindow: parseInt(process.env['RATE_LIMIT_WINDOW'] ?? '60000', 10),
    allowList: env.NODE_ENV === 'development' || env.MM_EMBEDDED ? LOOPBACK_ADDRESSES : [],
    errorResponseBuilder: (request, context) => {
      const message = `Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)}s.`;
      if (!request.url.startsWith('/trpc/')) return { statusCode: TOO_MANY_REQUESTS_STATUS, error: 'Too Many Requests', message };
      return {
        error: {
          json: {
            message,
            code: TOO_MANY_REQUESTS_RPC_CODE,
            data: { code: 'TOO_MANY_REQUESTS', httpStatus: TOO_MANY_REQUESTS_STATUS },
          },
        },
      };
    },
  });

  await fastify.register(cors, {
    origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
    credentials: true,
  });

  await fastify.register(cookie, {
    secret: env.SESSION_SECRET,
  });
};
