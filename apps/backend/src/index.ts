import Fastify, { type FastifyBaseLogger } from 'fastify';
import { ensureDatabaseExists } from './db/bootstrap';
import { runMigrations } from './db/migrate';
import { DatabaseUnreachableError, assertDatabaseReachable } from './db/readiness';
import { env } from './env';
import { registerHttpPlugins } from './server/http-plugins';
import { listenWithFallback } from './server/listen';
import { registerRendererStatic } from './server/renderer-static';
import { readBackendRuntime, removeBackendRuntime, writeBackendRuntime } from './server/runtime-file';
import { logDemoServerReady, logServerReady, startPriceStreams, startTradingServices, stopTradingServices } from './server/start-services';
import { registerApiDescription, registerStatusRoutes } from './server/status-routes';
import { registerTrpc } from './server/trpc-plugin';
import { BACKEND_RUNTIME_FILE } from './utils/runtime-dirs';
import { logger } from './logging/logger';
import { initializeWebSocket } from './services/websocket';
import { ROOM_HANDLERS } from './services/websocket-rooms';
import { setWebSocketService } from './trpc/context';

const serverLogger: FastifyBaseLogger = logger.child({}, { level: 'warn' });

const fastify = Fastify({
  loggerInstance: serverLogger,
  routerOptions: {
    maxParamLength: 5000,
  },
});

const prepareDatabase = async (): Promise<void> => {
  if (env.MM_EMBEDDED && (await ensureDatabaseExists(env.DATABASE_URL))) logger.info('> Database created');

  await assertDatabaseReachable();

  if (!env.MM_RUN_MIGRATIONS) return;
  await runMigrations();
  logger.info('> Database migrations applied');
};

const listen = async (): Promise<number> => {
  const preferredPort = parseInt(env.PORT, 10);
  const port = await listenWithFallback(fastify, {
    port: preferredPort,
    host: env.HOST,
    strict: env.PORT_STRICT || env.MM_EMBEDDED,
    previousPort: readBackendRuntime(BACKEND_RUNTIME_FILE)?.port ?? null,
  });
  if (port !== preferredPort) fastify.log.warn(`> Port ${preferredPort} is in use by another process; listening on ${port} instead`);
  if (!env.MM_EMBEDDED) writeBackendRuntime(BACKEND_RUNTIME_FILE, port);
  return port;
};

const start = async (): Promise<void> => {
  try {
    await prepareDatabase();
    await registerHttpPlugins(fastify);
    await registerTrpc(fastify);
    registerStatusRoutes(fastify);
    if (env.MM_RENDERER_DIR) await registerRendererStatic(fastify, env.MM_RENDERER_DIR);
    else registerApiDescription(fastify);

    if (!env.DEMO_MODE) {
      const { startCustomSymbolService } = await import('./services/custom-symbols/custom-symbol-service');
      await startCustomSymbolService();
      logger.trace('> Custom symbol service started');
    }

    const port = await listen();
    setWebSocketService(initializeWebSocket(fastify.server, ROOM_HANDLERS));
    await startPriceStreams();

    if (env.DEMO_MODE) {
      logDemoServerReady(port);
      return;
    }
    await startTradingServices(fastify.log);
    logServerReady(port);
  } catch (err) {
    if (err instanceof DatabaseUnreachableError) fastify.log.fatal(err.message);
    else fastify.log.error(err);
    process.exit(1);
  }
};

const shutdown = async (reason: string): Promise<void> => {
  logger.info(`> Shutting down (${reason})`);
  if (!env.MM_EMBEDDED) removeBackendRuntime(BACKEND_RUNTIME_FILE);
  await stopTradingServices();
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

const parentPort = (process as NodeJS.Process & { parentPort?: { on(event: 'message', listener: (message: { data?: { type?: string } }) => void): void } }).parentPort;
parentPort?.on('message', (message) => {
  if (message.data?.type === 'shutdown') void shutdown('parent');
});

void start();

export type { AppRouter } from './trpc/router';
