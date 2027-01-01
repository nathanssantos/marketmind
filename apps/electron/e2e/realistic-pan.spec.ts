import { test, expect } from '@playwright/test';
import { generateKlines } from './helpers/klineFixtures';
import { installTrpcMock } from './helpers/trpcMock';
import { waitForSocket } from './helpers/socketBridge';
import {
  enablePerfOverlay,
  readPerfSnapshot,
  refreshPerfFlag,
  resetPerfMonitor,
  waitForChartReady,
  waitForFrames,
} from './helpers/chartTestSetup';
import {
  buildLayout,
  realChartPan,
  startRealisticEmitter,
  waitForPanelsMounted,
  type ScenarioLayout,
} from './helpers/realPanScenario';

const SCENARIOS: ScenarioLayout[] = [
  {
    name: 'minimal: 1 chart + ticket',
    charts: 0,
    panels: ['ticket'],
  },
  {
    name: 'multi-chart: 3 charts + ticket',
    charts: 2,
    panels: ['ticket'],
  },
  {
    name: 'order-flow heavy: 1 chart + ticket + order book + flow metrics',
    charts: 0,
    panels: ['ticket', 'orderBook', 'orderFlowMetrics'],
  },
  {
    name: 'auto-trading layout: chart + watchers + setup + activity + positions',
    charts: 0,
    panels: ['watchers', 'autoTradingActivity', 'positions', 'ticket'],
  },
  {
    name: 'kitchen sink: 2 charts + every panel kind',
    charts: 1,
    panels: [
      'ticket', 'orders', 'portfolio', 'positions',
      'orderBook', 'orderFlowMetrics',
      'watchers', 'autoTradingActivity',
      'marketFearGreed', 'marketBtcDominance', 'marketMvrv',
      'marketOpenInterest', 'marketLongShort',
    ],
  },
];

const PAN_DURATION_MS = 3000;
const QUERIES_SETTLE_MS = 1500;
const STREAM_WARMUP_FRAMES = 30;
const PAN_TAIL_FRAMES = 18;

test.describe('Realistic pan: long pan with all streams firing', () => {
  test.setTimeout(60_000);

  for (const scenario of SCENARIOS) {
    test(`${scenario.name}`, async ({ page }) => {
      await enablePerfOverlay(page);
      const klines = generateKlines({ count: 500, symbol: 'BTCUSDT', interval: '1h' });
      await installTrpcMock(page, { klines });

      await page.goto('/');
      await waitForChartReady(page);
      await refreshPerfFlag(page);
      await waitForSocket(page);

      await buildLayout(page, scenario);
      await waitForPanelsMounted(page, scenario.panels);

      await page.waitForTimeout(QUERIES_SETTLE_MS);

      const emitter = await startRealisticEmitter(page, ['BTCUSDT']);

      await waitForFrames(page, STREAM_WARMUP_FRAMES);

      await resetPerfMonitor(page);

      await realChartPan(page, PAN_DURATION_MS);

      await waitForFrames(page, PAN_TAIL_FRAMES);

      const snap = await readPerfSnapshot(page);
      const stats = await emitter.stop();

      expect(stats.emitted.bookTicker, 'bookTicker should have fired').toBeGreaterThan(50);
      expect(stats.emitted.depth, 'depth should have fired').toBeGreaterThan(20);
      expect(stats.emitted.orderFlow, 'orderFlowMetrics should have fired').toBeGreaterThan(20);

      expect(snap.fps, `fps ${snap.fps} during pan in [${scenario.name}]`).toBeGreaterThanOrEqual(30);
      expect(snap.droppedFrames, `dropped frames during pan in [${scenario.name}]`).toBeLessThan(30);

      const bookTickerStat = snap.liveStreams.find((s) => s.event === 'bookTicker:update');
      if (bookTickerStat && bookTickerStat.totalReceived > 0) {
        const ratio = bookTickerStat.totalFlushed / bookTickerStat.totalReceived;
        expect(ratio, `bookTicker flush ratio in [${scenario.name}] (recv ${bookTickerStat.totalReceived}, flushed ${bookTickerStat.totalFlushed})`).toBeLessThan(0.25);
      }
    });
  }
});
