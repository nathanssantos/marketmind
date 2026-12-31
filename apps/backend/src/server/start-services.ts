import type { FastifyBaseLogger } from 'fastify';
import { STARTUP_CONFIG } from '../constants';
import { db } from '../db/client';
import { logger } from '../logging/logger';

const COOLDOWN_CLEANUP_MINUTES = 60;
const FEES_AUDIT = { feesCap: 1000, feesDays: 90, feesRateMs: 150 } as const;

export const startPriceStreams = async (): Promise<void> => {
  const [
    { binancePriceStreamService },
    { binanceKlineStreamService, binanceFuturesKlineStreamService },
    { positionMonitorService },
  ] = await Promise.all([
    import('../services/binance/binance-price-stream'),
    import('../services/binance/binance-kline-stream'),
    import('../services/position-monitor'),
  ]);

  binancePriceStreamService.start(positionMonitorService);
  binanceKlineStreamService.start();
  binanceFuturesKlineStreamService.start();
};

const startPositionServices = async (): Promise<void> => {
  const { startBinanceTimeSync } = await import('../services/binance/binance-time-sync');
  await startBinanceTimeSync();

  const [
    { binanceUserStreamService },
    { binanceFuturesUserStreamService },
    { positionSyncService },
    { positionMonitorService },
  ] = await Promise.all([
    import('../services/binance/binance-user-stream'),
    import('../services/binance/binance-futures-user-stream'),
    import('../services/position-sync/position-sync'),
    import('../services/position-monitor'),
  ]);

  positionMonitorService.start();

  await Promise.all([
    binanceUserStreamService.start(),
    binanceFuturesUserStreamService.start(),
    positionSyncService.start(),
  ]);

  const { startConfirmingEntriesInDoubt } = await import('../services/trading/confirm-entry-in-doubt');
  startConfirmingEntriesInDoubt();

  const { autoTradingScheduler } = await import('../services/auto-trading/auto-trading-scheduler');
  await autoTradingScheduler.restoreWatchersFromDb();

  const { cooldownService } = await import('../services/auto-trading/cooldown');
  cooldownService.startCleanupScheduler(COOLDOWN_CLEANUP_MINUTES);
};

const startMaintenance = async (): Promise<void> => {
  const { startCleanupScheduler } = await import('../services/account/cleanup');
  startCleanupScheduler();

  const { fundingRateService } = await import('../services/market-data/funding-rate-service');
  fundingRateService.start();

  const { getKlineMaintenance } = await import('../services/kline-maintenance');
  await getKlineMaintenance().start({ skipStartupSync: true, delayMs: STARTUP_CONFIG.KLINE_MAINTENANCE_DELAY_MS, gapsOnly: true });

  const { orderSyncService } = await import('../services/order-sync/order-sync');
  await orderSyncService.start({ autoCancelOrphans: false, autoFixMismatches: true, delayFirstSync: STARTUP_CONFIG.ORDER_SYNC_DELAY_MS });
};

const scheduleAudits = (log: FastifyBaseLogger): void => {
  setTimeout(() => {
    void import('../services/startup-audit').then(({ runStartupAudit }) => {
      runStartupAudit().catch((err: unknown) => {
        log.error({ err }, '[startup-audit] Unhandled error');
      });
    });
  }, STARTUP_CONFIG.AUDIT_DELAY_MS);

  const intervalMs =
    parseInt(process.env['AUDIT_PERIODIC_INTERVAL_MS'] ?? '', 10)
    || STARTUP_CONFIG.AUDIT_PERIODIC_INTERVAL_MS;
  void import('../services/startup-audit').then(({ startPeriodicAuditScheduler }) => {
    startPeriodicAuditScheduler({ intervalMs, ...FEES_AUDIT });
  });
};

const startIncomeAndSignals = async (): Promise<void> => {
  const { startIncomeSync } = await import('../services/income-events');
  startIncomeSync({ delayFirstSync: STARTUP_CONFIG.INCOME_SYNC_DELAY_MS });

  const { startStrategySignalAlerts } = await import('../services/strategy-signals');
  startStrategySignalAlerts();

  const { indicatorSchedulerService } = await import('../services/market-data/indicator-scheduler');
  await indicatorSchedulerService.start();
};

const readHeatmapSymbols = async (): Promise<string[]> => {
  const { heatmapAlwaysCollectSymbols } = await import('../db/schema');
  const rows = await db.select().from(heatmapAlwaysCollectSymbols);
  return rows.length > 0 ? rows.map(({ symbol }) => symbol) : ['BTCUSDT'];
};

const startMarketStreams = async (): Promise<void> => {
  const { binanceBookTickerStreamService } = await import('../services/binance/binance-book-ticker-stream');
  const { binanceMarkPriceStreamService } = await import('../services/binance/binance-mark-price-stream');
  const { binanceAggTradeStreamService } = await import('../services/binance/binance-agg-trade-stream');
  const { binanceDepthStreamService } = await import('../services/binance/binance-depth-stream');
  const { createBinanceFuturesClientForPrices } = await import('../services/binance/binance-client');

  binanceBookTickerStreamService.start();
  binanceMarkPriceStreamService.start();
  binanceAggTradeStreamService.start();
  binanceDepthStreamService.start(createBinanceFuturesClientForPrices());

  const symbols = await readHeatmapSymbols();
  for (const symbol of symbols) binanceDepthStreamService.subscribe(symbol.toLowerCase());

  const { binanceLiquidationStreamService } = await import('../services/binance/binance-liquidation-stream');
  binanceLiquidationStreamService.start();

  const { liquidityHeatmapAggregator } = await import('../services/market-data/liquidity-heatmap-aggregator');
  liquidityHeatmapAggregator.start(binanceDepthStreamService, binanceLiquidationStreamService, symbols);
};

export const startTradingServices = async (log: FastifyBaseLogger): Promise<void> => {
  await startPositionServices();
  await startMaintenance();
  scheduleAudits(log);
  await startIncomeAndSignals();
  await startMarketStreams();
};

export const stopTradingServices = async (): Promise<void> => {
  const { liquidityHeatmapAggregator } = await import('../services/market-data/liquidity-heatmap-aggregator');
  await liquidityHeatmapAggregator.stop();
};

export const logDemoServerReady = (port: number): void => {
  logger.info(`> Backend server running on http://localhost:${port} [DEMO MODE]`);
  logger.trace(`> tRPC endpoint: http://localhost:${port}/trpc`);
  logger.trace('> WebSocket server initialized');
  logger.trace('> Binance price stream service started');
  logger.trace('> Binance kline stream service started (SPOT + FUTURES)');
  logger.trace('> Trading services SKIPPED (demo mode)');
};

export const logServerReady = (port: number): void => {
  logger.info(`> Backend server running on http://localhost:${port}`);
  logger.trace(`> tRPC endpoint: http://localhost:${port}/trpc`);
  logger.trace('> WebSocket server initialized');
  logger.trace('> Position monitor service started');
  logger.trace('> Binance price stream service started');
  logger.trace('> Binance kline stream service started (SPOT + FUTURES)');
  logger.trace('> Binance user stream service started (SPOT + FUTURES)');
  logger.trace('> Indicator scheduler started (snapshots every 30min)');
};
