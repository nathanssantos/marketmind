import { test, expect, type Page } from '@playwright/test';
import { generateKlines } from './helpers/klineFixtures';
import { installTrpcMock } from './helpers/trpcMock';
import { waitForSocket } from './helpers/socketBridge';
import { waitForChartReady } from './helpers/chartTestSetup';
import { buildLayout, waitForPanelsMounted } from './helpers/realPanScenario';

const waitForBusListenerCount = (
  page: Page,
  event: string,
  op: 'gt' | 'eq',
  value: number,
  timeoutMs = 8_000,
): Promise<void> =>
  page.waitForFunction(
    ({ e, operation, v }: { e: string; operation: string; v: number }) => {
      const count = window.__socketTestBridge?.getBusListenerCount(e) ?? 0;
      return operation === 'gt' ? count > v : count === v;
    },
    { e: event, operation: op, v: value },
    { timeout: timeoutMs },
  ).then(() => undefined);

declare global {
  interface Window {
    __layoutStore?: {
      getState: () => {
        activeLayoutId: string;
        layoutPresets: Array<{ id: string; grid: Array<{ id: string; kind?: string }> }>;
        addNamedPanel: (layoutId: string, kind: string) => void;
        removePanel: (layoutId: string, panelId: string) => void;
        setPanelWindowState: (layoutId: string, panelId: string, state: 'normal' | 'minimized' | 'maximized') => void;
      };
    };
    __socketTestBridge?: {
      emit: (event: string, payload: unknown) => void;
      getListenerCount: (event: string) => number;
      getBusListenerCount: (event: string) => number;
      getActiveRoomCount: () => number;
      listEvents: () => string[];
    };
  }
}

const findPanelId = async (page: import('@playwright/test').Page, kind: string): Promise<string> =>
  page.evaluate((k) => {
    const store = window.__layoutStore?.getState();
    if (!store || !store.activeLayoutId) throw new Error('layout store not ready');
    const layout = store.layoutPresets.find((l) => l.id === store.activeLayoutId)!;
    const panel = layout.grid.find((p) => p.kind === k);
    if (!panel) throw new Error(`no ${k} panel found`);
    return panel.id;
  }, kind);

const layoutId = (page: import('@playwright/test').Page): Promise<string> =>
  page.evaluate(() => {
    const store = window.__layoutStore!.getState();
    return store.activeLayoutId;
  });

test.describe('pauseWhenIdle: WS subscription release on panel unmount', () => {
  test.setTimeout(45_000);

  test('order book panel: minimizing releases the depth listener', async ({ page }) => {
    const klines = generateKlines({ count: 100, symbol: 'BTCUSDT', interval: '1h' });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForSocket(page);

    expect(await page.evaluate(() => window.__socketTestBridge!.getBusListenerCount('depth:update'))).toBe(0);

    await buildLayout(page, { name: 'with-orderBook', charts: 0, panels: ['orderBook'] });
    await waitForPanelsMounted(page, ['orderBook']);
    await waitForBusListenerCount(page, 'depth:update', 'gt', 0);

    expect(
      await page.evaluate(() => window.__socketTestBridge!.getBusListenerCount('depth:update')),
      'depth:update should have at least one listener while orderBook is mounted',
    ).toBeGreaterThan(0);

    const id = await findPanelId(page, 'orderBook');
    const lid = await layoutId(page);
    await page.evaluate(({ layoutId: l, panelId }) => {
      window.__layoutStore!.getState().setPanelWindowState(l, panelId, 'minimized');
    }, { layoutId: lid, panelId: id });
    await waitForBusListenerCount(page, 'depth:update', 'eq', 0);

    expect(
      await page.evaluate(() => window.__socketTestBridge!.getBusListenerCount('depth:update')),
      'depth:update listener should be released after minimize',
    ).toBe(0);

    await page.evaluate(({ layoutId: l, panelId }) => {
      window.__layoutStore!.getState().setPanelWindowState(l, panelId, 'normal');
    }, { layoutId: lid, panelId: id });
    await waitForBusListenerCount(page, 'depth:update', 'gt', 0);

    expect(
      await page.evaluate(() => window.__socketTestBridge!.getBusListenerCount('depth:update')),
    ).toBeGreaterThan(0);
  });

  test('multiple consumers of the same stream: ref-count holds while ANY panel is open', async ({ page }) => {
    const klines = generateKlines({ count: 100, symbol: 'BTCUSDT', interval: '1h' });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForSocket(page);

    await buildLayout(page, {
      name: 'two-consumers',
      charts: 0,
      panels: ['ticket', 'orderFlowMetrics'],
    });
    await waitForPanelsMounted(page, ['ticket', 'orderFlowMetrics']);
    await waitForBusListenerCount(page, 'bookTicker:update', 'gt', 0);
    await waitForBusListenerCount(page, 'orderFlowMetrics:update', 'gt', 0);

    expect(
      await page.evaluate(() => window.__socketTestBridge!.getBusListenerCount('bookTicker:update')),
      'ticket → bookTicker',
    ).toBeGreaterThan(0);
    expect(
      await page.evaluate(() => window.__socketTestBridge!.getBusListenerCount('orderFlowMetrics:update')),
      'orderFlowMetrics → orderFlowMetrics',
    ).toBeGreaterThan(0);

    const ticketId = await findPanelId(page, 'ticket');
    const lid = await layoutId(page);
    await page.evaluate(({ layoutId: l, panelId }) => {
      window.__layoutStore!.getState().removePanel(l, panelId);
    }, { layoutId: lid, panelId: ticketId });
    await waitForBusListenerCount(page, 'bookTicker:update', 'eq', 0);

    expect(
      await page.evaluate(() => window.__socketTestBridge!.getBusListenerCount('bookTicker:update')),
      'bookTicker should release when ticket unmounts',
    ).toBe(0);
    expect(
      await page.evaluate(() => window.__socketTestBridge!.getBusListenerCount('orderFlowMetrics:update')),
      'orderFlowMetrics should stay active while orderFlowMetrics is mounted',
    ).toBeGreaterThan(0);
  });
});
