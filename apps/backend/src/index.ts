import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import { STARTUP_CONFIG } from './constants';
import { db } from './db/client';
import { ensureDatabaseExists } from './db/bootstrap';
import { runMigrations } from './db/migrate';
import { DatabaseUnreachableError, assertDatabaseReachable } from './db/readiness';
import { env } from './env';
import { listenWithFallback } from './server/listen';
import { RENDERER_CONNECT_SRC, registerRendererStatic } from './server/renderer-static';
import { BACKEND_HEALTH_SERVICE, readBackendRuntime, removeBackendRuntime, writeBackendRuntime } from './server/runtime-file';
import { BACKEND_RUNTIME_FILE } from './utils/runtime-dirs';
import { logger } from './services/logger';
import { initializeWebSocket } from './services/websocket';
import { createContext, setWebSocketService } from './trpc/context';
import { appRouter } from './trpc/router';

const serverLogger: FastifyBaseLogger = logger.child({}, { level: 'warn' });

const fastify = Fastify({
  loggerInstance: serverLogger,
  routerOptions: {
    maxParamLength: 5000,
  },
});

const start = async (): Promise<void> => {
  try {
    if (env.MM_EMBEDDED && (await ensureDatabaseExists(env.DATABASE_URL))) logger.info('> Database created');

    await assertDatabaseReachable();

    if (env.MM_RUN_MIGRATIONS) {
      await runMigrations();
      logger.info('> Database migrations applied');
    }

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
      allowList: env.NODE_ENV === 'development' || env.MM_EMBEDDED ? ['127.0.0.1', '::1', '::ffff:127.0.0.1'] : [],
      errorResponseBuilder: (request, context) => {
        const message = `Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)}s.`;
        if (request.url.startsWith('/trpc/')) {
          return {
            error: {
              json: {
                message,
                code: -32004,
                data: { code: 'TOO_MANY_REQUESTS', httpStatus: 429 },
              },
            },
          };
        }
        return { statusCode: 429, error: 'Too Many Requests', message };
      },
    });

    await fastify.register(cors, {
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        
        if (env.NODE_ENV === 'development') {
          const isLocalhost = /^http:\/\/localhost:\d+$/.test(origin);
          callback(null, isLocalhost);
        } else {
          callback(null, origin === env.CORS_ORIGIN);
        }
      },
      credentials: true,
    });

    await fastify.register(cookie, {
      secret: env.SESSION_SECRET,
    });

    await fastify.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: {
        router: appRouter,
        createContext,
        onError({ path, error }: { path?: string; error: unknown }) {
          const code = (error as { code?: string } | null)?.code;
          // 4xx-equivalent codes are normal client-flow events (session expired,
          // input validation, missing resource) — not server errors. Log at debug
          // so they don't pollute prod error feeds. 5xx and unknown codes stay
          // at error level so real bugs are still surfaced.
          const is4xx =
            code === 'UNAUTHORIZED' ||
            code === 'FORBIDDEN' ||
            code === 'NOT_FOUND' ||
            code === 'BAD_REQUEST' ||
            code === 'CONFLICT' ||
            code === 'PRECONDITION_FAILED' ||
            code === 'PAYLOAD_TOO_LARGE' ||
            code === 'METHOD_NOT_SUPPORTED' ||
            code === 'TIMEOUT' ||
            code === 'UNPROCESSABLE_CONTENT' ||
            code === 'TOO_MANY_REQUESTS' ||
            code === 'CLIENT_CLOSED_REQUEST';
          // Network-outage fast-fails are infrastructural (DNS / interface
          // down between renderer poll and exchange) — logging the full
          // axios stack on each retry just floods the feed. Demote to debug.
          const isOutage = code === 'SERVICE_UNAVAILABLE';
          if (is4xx || isOutage) {
            logger.trace({ path, code }, 'tRPC client error');
          } else {
            fastify.log.error({ path, error }, 'tRPC error');
          }
        },
      },
    });

    fastify.get('/health', async () => ({
      status: 'ok',
      service: BACKEND_HEALTH_SERVICE,
      timestamp: new Date().toISOString(),
      version: process.env['npm_package_version'] ?? '0.31.0',
    }));

    fastify.get('/ready', async () => ({
      ready: true,
      timestamp: new Date().toISOString(),
    }));

    if (env.MM_RENDERER_DIR) {
      await registerRendererStatic(fastify, env.MM_RENDERER_DIR);
    } else {
      fastify.get('/', async () => ({
        name: 'MarketMind API',
        version: process.env['npm_package_version'] ?? '0.31.0',
        endpoints: {
          health: '/health',
          ready: '/ready',
          trpc: '/trpc',
        },
      }));
    }

    // Custom symbol service must be loaded BEFORE we start accepting
    // tRPC requests. Otherwise the renderer connecting on `fastify.listen`
    // can fire kline queries for composite symbols (POLITIFI etc.) before
    // `customSymbolSet` is populated — `isCustomSymbolSync` returns false,
    // kline-prefetch falls through to direct Binance API and 400's because
    // the symbol doesn't exist on the exchange. Demo mode skips this since
    // it doesn't start trading services at all.
    if (!env.DEMO_MODE) {
      const { startCustomSymbolService } = await import('./services/custom-symbol-service');
      await startCustomSymbolService();
      logger.trace('> Custom symbol service started');
    }

    const preferredPort = parseInt(env.PORT, 10);
    const port = await listenWithFallback(fastify, {
      port: preferredPort,
      host: env.HOST,
      strict: env.PORT_STRICT || env.MM_EMBEDDED,
      previousPort: readBackendRuntime(BACKEND_RUNTIME_FILE)?.port ?? null,
    });
    if (port !== preferredPort) fastify.log.warn(`> Port ${preferredPort} is in use by another process; listening on ${port} instead`);
    if (!env.MM_EMBEDDED) writeBackendRuntime(BACKEND_RUNTIME_FILE, port);

    const websocketService = initializeWebSocket(fastify.server);
    setWebSocketService(websocketService);

    const [
      { binancePriceStreamService },
      { binanceKlineStreamService, binanceFuturesKlineStreamService },
    ] = await Promise.all([
      import('./services/binance-price-stream'),
      import('./services/binance-kline-stream'),
    ]);

    binancePriceStreamService.start();
    binanceKlineStreamService.start();
    binanceFuturesKlineStreamService.start();

    if (env.DEMO_MODE) {
      logger.info(`> Backend server running on http://localhost:${port} [DEMO MODE]`);
      logger.trace(`> tRPC endpoint: http://localhost:${port}/trpc`);
      logger.trace(`> WebSocket server initialized`);
      logger.trace(`> Binance price stream service started`);
      logger.trace(`> Binance kline stream service started (SPOT + FUTURES)`);
      logger.trace(`> Trading services SKIPPED (demo mode)`);
    } else {
      // Bootstrap the Binance server-time offset BEFORE any service spins
      // up an authed client. Signed requests fail with -1021 if the local
      // clock drifts ahead of Binance; this awaits one `/time` poll so the
      // first authed call already carries the correct offset, then refreshes
      // on an interval. See services/binance-time-sync.ts.
      const { startBinanceTimeSync } = await import('./services/binance-time-sync');
      await startBinanceTimeSync();

      const [
        { positionMonitorService },
        { binanceUserStreamService },
        { binanceFuturesUserStreamService },
        { positionSyncService },
      ] = await Promise.all([
        import('./services/position-monitor'),
        import('./services/binance-user-stream'),
        import('./services/binance-futures-user-stream'),
        import('./services/position-sync'),
      ]);

      positionMonitorService.start();

      await Promise.all([
        binanceUserStreamService.start(),
        binanceFuturesUserStreamService.start(),
        positionSyncService.start(),
      ]);

      const { startConfirmingEntriesInDoubt } = await import('./services/trading/confirm-entry-in-doubt');
      startConfirmingEntriesInDoubt();

      const { autoTradingScheduler } = await import('./services/auto-trading-scheduler');
      await autoTradingScheduler.restoreWatchersFromDb();

      const { cooldownService } = await import('./services/cooldown');
      cooldownService.startCleanupScheduler(60);

      const { startCleanupScheduler } = await import('./services/cleanup');
      startCleanupScheduler();

      const { fundingRateService } = await import('./services/funding-rate-service');
      fundingRateService.start();

      const { getKlineMaintenance } = await import('./services/kline-maintenance');
      await getKlineMaintenance().start({ skipStartupSync: true, delayMs: STARTUP_CONFIG.KLINE_MAINTENANCE_DELAY_MS, gapsOnly: true });

      const { orderSyncService } = await import('./services/order-sync');
      await orderSyncService.start({ autoCancelOrphans: false, autoFixMismatches: true, delayFirstSync: STARTUP_CONFIG.ORDER_SYNC_DELAY_MS });

      setTimeout(() => {
        void import('./services/startup-audit').then(({ runStartupAudit }) => {
          runStartupAudit().catch((err) => {
            fastify.log.error({ err }, '[startup-audit] Unhandled error');
          });
        });
      }, STARTUP_CONFIG.AUDIT_DELAY_MS);

      // Periodic re-audit. The boot audit catches drift at startup; this
      // catches drift that accumulates while the process is alive (stale
      // fee columns, silent missed user-stream events, etc.). Uses the
      // CLI's wide scope by default — feesCap=1000, feesDays=90 — which
      // takes ~6 min per wallet at 150ms/trade. Frequency is in
      // STARTUP_CONFIG.AUDIT_PERIODIC_INTERVAL_MS (default 7 days);
      // override with the AUDIT_PERIODIC_INTERVAL_MS env to retune
      // without a redeploy.
      const periodicAuditInterval =
        parseInt(process.env['AUDIT_PERIODIC_INTERVAL_MS'] ?? '', 10)
        || STARTUP_CONFIG.AUDIT_PERIODIC_INTERVAL_MS;
      void import('./services/startup-audit').then(({ startPeriodicAuditScheduler }) => {
        startPeriodicAuditScheduler({
          intervalMs: periodicAuditInterval,
          feesCap: 1000,
          feesDays: 90,
          feesRateMs: 150,
        });
      });

      const { startIncomeSync } = await import('./services/income-events');
      startIncomeSync({ delayFirstSync: STARTUP_CONFIG.INCOME_SYNC_DELAY_MS });

      const { startStrategySignalAlerts } = await import('./services/strategy-signals');
      startStrategySignalAlerts();

      const { indicatorSchedulerService } = await import('./services/indicator-scheduler');
      await indicatorSchedulerService.start();

      const { binanceBookTickerStreamService } = await import('./services/binance-book-ticker-stream');
      const { binanceMarkPriceStreamService } = await import('./services/binance-mark-price-stream');
      const { binanceAggTradeStreamService } = await import('./services/binance-agg-trade-stream');
      const { binanceDepthStreamService } = await import('./services/binance-depth-stream');
      const { createBinanceClientForPrices } = await import('./services/binance-client');

      binanceBookTickerStreamService.start();
      binanceMarkPriceStreamService.start();
      binanceAggTradeStreamService.start();
      binanceDepthStreamService.start(createBinanceClientForPrices());

      const { heatmapAlwaysCollectSymbols } = await import('./db/schema');
      const alwaysCollectRows = await db.select().from(heatmapAlwaysCollectSymbols);
      const symbols = alwaysCollectRows.length > 0
        ? alwaysCollectRows.map(r => r.symbol)
        : ['BTCUSDT'];
      for (const s of symbols) binanceDepthStreamService.subscribe(s.toLowerCase());

      const { binanceLiquidationStreamService } = await import('./services/binance-liquidation-stream');
      binanceLiquidationStreamService.start();

      const { liquidityHeatmapAggregator } = await import('./services/liquidity-heatmap-aggregator');
      liquidityHeatmapAggregator.start(binanceDepthStreamService, binanceLiquidationStreamService, symbols);

      setTimeout(() => {
        void (async () => {
          try {
            const { getScalpingScheduler } = await import('./services/scalping/scalping-scheduler');
            await getScalpingScheduler().restoreFromDb();
          } catch (err) {
            fastify.log.error({ err }, '[scalping-scheduler] Failed to restore from DB');
          }
        })();
      }, STARTUP_CONFIG.AUDIT_DELAY_MS);

      logger.info(`> Backend server running on http://localhost:${port}`);
      logger.trace(`> tRPC endpoint: http://localhost:${port}/trpc`);
      logger.trace(`> WebSocket server initialized`);
      logger.trace(`> Position monitor service started`);
      logger.trace(`> Binance price stream service started`);
      logger.trace(`> Binance kline stream service started (SPOT + FUTURES)`);
      logger.trace(`> Binance user stream service started (SPOT + FUTURES)`);
      logger.trace(`> Indicator scheduler started (snapshots every 30min)`);
    }
  } catch (err) {
    if (err instanceof DatabaseUnreachableError) fastify.log.fatal(err.message);
    else fastify.log.error(err);
    process.exit(1);
  }
};

const shutdown = async (reason: string): Promise<void> => {
  logger.info(`> Shutting down (${reason})`);
  if (!env.MM_EMBEDDED) removeBackendRuntime(BACKEND_RUNTIME_FILE);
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
