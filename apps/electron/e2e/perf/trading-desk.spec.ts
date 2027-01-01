import type { IndicatorParamValue } from '@marketmind/trading-core';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type CDPSession, type Page } from '@playwright/test';
import { GRID_VERSION, type GridPanelConfig } from '../../src/shared/types/layout';
import { DEFAULT_LAYOUT_SEED } from '../../src/renderer/store/seed/defaultLayoutSeed';
import { installFrameProbe, startFrameProbe, stopFrameProbe } from '../helpers/frameProbe';
import { generateKlines, type TestKline } from '../helpers/klineFixtures';
import { startRealisticEmitter, type KlineStreamCadence } from '../helpers/realPanScenario';
import { installTrpcMock } from '../helpers/trpcMock';
import { enablePerfOverlay, readPerfSnapshot, refreshPerfFlag, resetPerfMonitor, waitForChartReady } from '../helpers/chartTestSetup';

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULT_TAG = process.env['TRADING_DESK_TAG'] ?? 'run';
const PROFILE = process.env['PERF_PROFILE'] === '1';
const USES_GPU = process.env['PERF_GPU'] === '1';
const GPU_ARGS = ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const KLINES = 10_000;
const LAST_PRICE = 80_000;
const SETTLE_MS = 1_500;
const MEASURE_MS = 6_000;
const INPUT_INTERVAL_MS = 8;
const TOP_FUNCTIONS = 25;
const MINUTE_MS = 60_000;

const TIMEFRAMES = { '15m': 15 * MINUTE_MS, '1h': 60 * MINUTE_MS, '4h': 240 * MINUTE_MS } as const;
type Timeframe = keyof typeof TIMEFRAMES;

const INDICATORS: { catalogType: string; params: Record<string, IndicatorParamValue> }[] = [
  { catalogType: 'stoch', params: { period: 14, smoothK: 3, smoothD: 3, color: '#2196f3', lineWidth: 1 } },
  { catalogType: 'ema', params: { period: 9, color: '#ff00ff', lineWidth: 1 } },
  { catalogType: 'ema', params: { period: 21, color: '#00897b', lineWidth: 1 } },
  { catalogType: 'ema', params: { period: 200, color: '#607d8b', lineWidth: 2 } },
  { catalogType: 'volume', params: {} },
];

const chartPanel = (timeframe: Timeframe, gridPosition: GridPanelConfig['gridPosition']) => ({
  id: `desk-${timeframe}`, kind: 'chart' as const, timeframe, chartType: 'kline' as const, gridPosition, windowState: 'normal' as const,
});

const MAXIMIZED = [chartPanel('15m', { x: 0, y: 0, w: 192, h: 70 })];
const THREE_CHARTS = [
  chartPanel('15m', { x: 0, y: 0, w: 117, h: 50 }),
  chartPanel('1h', { x: 117, y: 0, w: 42, h: 25 }),
  chartPanel('4h', { x: 117, y: 25, w: 42, h: 25 }),
  { id: 'desk-ticket', kind: 'ticket' as const, gridPosition: { x: 159, y: 25, w: 33, h: 25 }, windowState: 'normal' as const },
  { id: 'desk-portfolio', kind: 'portfolio' as const, gridPosition: { x: 159, y: 0, w: 33, h: 25 }, windowState: 'normal' as const },
  { id: 'desk-positions', kind: 'positions' as const, gridPosition: { x: 0, y: 50, w: 96, h: 20 }, windowState: 'normal' as const },
  { id: 'desk-orders', kind: 'orders' as const, gridPosition: { x: 96, y: 50, w: 96, h: 20 }, windowState: 'normal' as const },
];

type Gesture = 'still' | 'hover' | 'pan' | 'pan-with-pauses' | 'wheel';
const PAUSE_EVERY_STEPS = 60;
const PAUSE_MS = 300;
const ZOOM_OUT_STEPS = 40;

const pricedAt = (klines: TestKline[], price: number): TestKline[] => {
  const scale = price / klines.at(-1)!.close;
  return klines.map((kline) => ({ ...kline, open: kline.open * scale, high: kline.high * scale, low: kline.low * scale, close: kline.close * scale }));
};

const layoutOf = (grid: unknown[]) => ({
  ...DEFAULT_LAYOUT_SEED,
  layoutPresets: DEFAULT_LAYOUT_SEED.layoutPresets.map((preset) => (preset.id === DEFAULT_LAYOUT_SEED.activeLayoutId ? { ...preset, grid } : preset)),
  gridVersion: GRID_VERSION,
});

const setIndicators = (page: Page, panelIds: string[]): Promise<void> =>
  page.evaluate(({ indicators, panels }) => {
    const store = window.__indicatorStore;
    if (!store) throw new Error('indicator store not exposed on window');
    for (const { id } of [...store.getState().instances]) store.getState().removeInstance(id);
    for (const panelId of panels) {
      for (const [index, { catalogType, params }] of indicators.entries()) {
        store.getState().addInstance({ userIndicatorId: `desk_${index}`, catalogType, params, visible: true, panelId });
      }
    }
  }, { indicators: INDICATORS, panels: panelIds });

const drive = async (page: Page, gesture: Gesture, durationMs: number): Promise<void> => {
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('canvas has no bounding box');
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const startedAt = Date.now();
  if (gesture === 'still') {
    await page.waitForTimeout(durationMs);
    return;
  }
  await page.mouse.move(center.x, center.y);
  const holdsTheButton = gesture === 'pan' || gesture === 'pan-with-pauses';
  if (holdsTheButton) await page.mouse.down();
  let step = 0;
  while (Date.now() - startedAt < durationMs) {
    const sweep = Math.sin(step / 60) * box.width * 0.35;
    if (gesture === 'wheel') await page.mouse.wheel(0, Math.floor(step / 40) % 2 === 0 ? 40 : -40);
    else await page.mouse.move(center.x + sweep, center.y + Math.cos(step / 45) * box.height * 0.2);
    const pauses = gesture === 'pan-with-pauses' && step % PAUSE_EVERY_STEPS === PAUSE_EVERY_STEPS - 1;
    await page.waitForTimeout(pauses ? PAUSE_MS : INPUT_INTERVAL_MS);
    step += 1;
  }
  if (holdsTheButton) await page.mouse.up();
};

const zoomOut = async (page: Page): Promise<void> => {
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('canvas has no bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let step = 0; step < ZOOM_OUT_STEPS; step += 1) {
    await page.mouse.wheel(0, 40);
    await page.waitForTimeout(INPUT_INTERVAL_MS);
  }
};

interface ProfileNode { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }

const heaviestFunctions = async (client: CDPSession) => {
  const { profile } = await client.send('Profiler.stop');
  const nameOf = new Map((profile.nodes as ProfileNode[]).map(({ id, callFrame }) => [
    id, `${callFrame.functionName || '(anonymous)'} ${callFrame.url.split('/').pop()?.split('?')[0] ?? ''}:${callFrame.lineNumber + 1}`,
  ]));
  const selfMs = new Map<string, number>();
  for (const [index, id] of (profile.samples ?? []).entries()) {
    const name = nameOf.get(id) ?? 'unknown';
    selfMs.set(name, (selfMs.get(name) ?? 0) + (profile.timeDeltas?.[index] ?? 0) / 1_000);
  }
  return [...selfMs.entries()].filter(([name]) => !name.startsWith('(idle)')).sort((a, b) => b[1] - a[1]).slice(0, TOP_FUNCTIONS)
    .map(([name, ms]) => `${ms.toFixed(0).padStart(6)} ms  ${name}`);
};

const SCENARIOS: Array<{ name: string; grid: GridPanelConfig[]; gesture: Gesture; live: boolean; isZoomedOut?: boolean }> = [
  { name: 'one-chart-still-live', grid: MAXIMIZED, gesture: 'still', live: true },
  { name: 'one-chart-hover-live', grid: MAXIMIZED, gesture: 'hover', live: true },
  { name: 'one-chart-pan', grid: MAXIMIZED, gesture: 'pan', live: false },
  { name: 'one-chart-pan-live', grid: MAXIMIZED, gesture: 'pan', live: true },
  { name: 'one-chart-paused-pan-live', grid: MAXIMIZED, gesture: 'pan-with-pauses', live: true },
  { name: 'one-chart-zoomed-out-pan-live', grid: MAXIMIZED, gesture: 'pan', live: true, isZoomedOut: true },
  { name: 'one-chart-wheel-live', grid: MAXIMIZED, gesture: 'wheel', live: true },
  { name: 'one-chart-wheel', grid: MAXIMIZED, gesture: 'wheel', live: false },
  { name: 'three-charts-still-live', grid: THREE_CHARTS, gesture: 'still', live: true },
  { name: 'three-charts-hover-live', grid: THREE_CHARTS, gesture: 'hover', live: true },
  { name: 'three-charts-pan-live', grid: THREE_CHARTS, gesture: 'pan', live: true },
];

if (USES_GPU) test.use({ channel: 'chromium', launchOptions: { args: ['--enable-precise-memory-info', '--js-flags=--expose-gc', ...GPU_ARGS] } });

test.describe('Trading desk cadence', () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1728, height: 1000 } });

  for (const { name, grid, gesture, live, isZoomedOut } of SCENARIOS) {
    test(name, async ({ page }) => {
      await enablePerfOverlay(page);
      await page.route('**/socket.io/**', (route) => route.abort());
      const klines = pricedAt(generateKlines({ count: KLINES, symbol: 'BTCUSDT', interval: '15m' }), LAST_PRICE);
      const layout = layoutOf(grid);
      await installTrpcMock(page, { klines, overrides: { 'layout.get': () => layout } });
      await page.goto('/');
      await waitForChartReady(page);
      await refreshPerfFlag(page);
      const charts = grid.filter((panel) => panel.kind === 'chart').map((panel) => panel.id);
      await setIndicators(page, charts);
      const streams: KlineStreamCadence[] = Object.entries(TIMEFRAMES).map(([interval, intervalMs]) => ({ interval, intervalMs, everyMs: 250 }));
      const emitter = live ? await startRealisticEmitter(page, ['BTCUSDT'], streams) : null;
      await page.waitForTimeout(SETTLE_MS);
      if (isZoomedOut) await zoomOut(page);
      await drive(page, gesture, SETTLE_MS);

      await installFrameProbe(page);
      await resetPerfMonitor(page);
      const client = await page.context().newCDPSession(page);
      if (PROFILE) {
        await client.send('Profiler.enable');
        await client.send('Profiler.setSamplingInterval', { interval: 200 });
        await client.send('Profiler.start');
      }
      await startFrameProbe(page);
      await drive(page, gesture, MEASURE_MS);
      const probe = await stopFrameProbe(page);
      const functions = PROFILE ? await heaviestFunctions(client) : [];
      const snapshot = await readPerfSnapshot(page);
      await emitter?.stop();

      writeFileSync(resolve(HERE, `trading-desk-${name}@${RESULT_TAG}.json`), JSON.stringify({ probe, snapshot, functions }, null, 2));
      const slowestSections = snapshot.sections.slice(0, 4).map((section) => `${section.name}:${section.avgMs.toFixed(1)}`).join(',');
      const renderCounts = snapshot.componentRenders.slice(0, 4).map((component) => `${component.name}:${component.total}`).join(',');
      console.log([
        `${name}@${RESULT_TAG}`,
        `gpu=${await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl'); const info = gl?.getExtension('WEBGL_debug_renderer_info'); return info ? String(gl?.getParameter(info.UNMASKED_RENDERER_WEBGL)).slice(0, 40) : 'none'; })}`,
        `canvases=${await page.locator('canvas').count()}`,
        `renders/s=${probe.renders.perSec.toFixed(1)}`,
        `gap p50/p95/max=${probe.renders.p50.toFixed(1)}/${probe.renders.p95.toFixed(1)}/${probe.renders.max.toFixed(1)}`,
        `js p50/p95/max=${probe.renderJsMs.p50.toFixed(1)}/${probe.renderJsMs.p95.toFixed(1)}/${probe.renderJsMs.max.toFixed(1)}`,
        `raf max=${probe.raf.max.toFixed(1)} missed=${probe.raf.missedVsyncs} (${probe.raf.missedPct.toFixed(1)}%)`,
        `long frames=${probe.longAnimationFrames.count} max=${probe.longAnimationFrames.maxMs.toFixed(0)}`,
        `heap=${probe.heapDeltaMB?.toFixed(0)}MB`,
        `sections=${slowestSections}`,
        `renders=${renderCounts}`,
      ].join(' | '));
      if (functions.length > 0) console.log(functions.join('\n'));
      expect(probe.durationMs).toBeGreaterThan(0);
    });
  }
});
