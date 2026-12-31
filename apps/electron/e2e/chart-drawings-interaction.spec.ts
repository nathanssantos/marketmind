import type { DrawingType } from '@marketmind/chart-studies';
import { test, expect, type Page } from '@playwright/test';
import { generateKlines } from './helpers/klineFixtures';
import { installTrpcMock } from './helpers/trpcMock';
import { waitForChartReady, waitForE2EBridge, waitForFrames } from './helpers/chartTestSetup';

const SYMBOL = 'BTCUSDT';
const INTERVAL = '1h';

const setActiveTool = async (page: Page, tool: DrawingType | null) => {
  await page.evaluate((t) => {
    window.__drawingStore?.getState().setActiveTool(t);
  }, tool);
};

const getCanvasRect = async (page: Page) => {
  const rect = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    const visibleWidth = Math.max(0, Math.min(r.right, window.innerWidth) - r.left);
    const visibleHeight = Math.max(0, Math.min(r.bottom, window.innerHeight) - r.top);
    return { left: r.left, top: r.top, width: visibleWidth, height: visibleHeight };
  });
  if (!rect) throw new Error('canvas not found');
  return rect;
};

const drawingsCount = (page: Page) =>
  page.evaluate(() => {
    const store = window.__drawingStore?.getState();
    if (!store) return 0;
    return Object.values(store.drawingsByKey ?? {}).reduce((acc, list) => acc + (list?.length ?? 0), 0);
  });

const lastDrawing = (page: Page) =>
  page.evaluate(() => {
    const store = window.__drawingStore?.getState();
    if (!store) return null;
    const all: Array<{ id: string; type: string }> = [];
    for (const list of Object.values(store.drawingsByKey ?? {})) {
      for (const d of list ?? []) all.push({ id: d.id, type: d.type });
    }
    return all[all.length - 1] ?? null;
  });

const activeTool = (page: Page) =>
  page.evaluate(() => window.__drawingStore?.getState().activeTool ?? null);

test.describe('Chart drawings — single-click two-point creation (line, ray, arrow)', () => {
  test.beforeEach(async ({ page }) => {
    const klines = generateKlines({ count: 300, symbol: SYMBOL, interval: INTERVAL });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForE2EBridge(page);
  });

  for (const tool of ['line', 'ray', 'arrow', 'trendLine'] as const) {
    test(`creates ${tool} via single-click drag`, async ({ page }) => {
      await setActiveTool(page, tool);
      const rect = await getCanvasRect(page);
      const p1 = { x: rect.left + rect.width * 0.3, y: rect.top + rect.height * 0.4 };
      const p2 = { x: rect.left + rect.width * 0.6, y: rect.top + rect.height * 0.5 };

      const before = await drawingsCount(page);
      await page.mouse.move(p1.x, p1.y);
      await page.mouse.down();
      await page.mouse.move(p2.x, p2.y, { steps: 10 });
      await page.mouse.up();
      await waitForFrames(page, 3);

      expect(await drawingsCount(page)).toBe(before + 1);
      const last = await lastDrawing(page);
      expect(last?.type).toBe(tool);

      expect(await activeTool(page)).toBe(tool);
    });

    test(`zero-length click on ${tool} does NOT add a degenerate drawing`, async ({ page }) => {
      await setActiveTool(page, tool);
      const rect = await getCanvasRect(page);
      const p1 = { x: rect.left + rect.width * 0.3, y: rect.top + rect.height * 0.4 };

      const before = await drawingsCount(page);
      await page.mouse.move(p1.x, p1.y);
      await page.mouse.down();
      await page.mouse.up();
      await waitForFrames(page, 3);

      expect(await drawingsCount(page)).toBe(before);
      expect(await activeTool(page)).toBeNull();
    });
  }
});

test.describe('Chart drawings — single-click point drawings (text, horizontalLine, verticalLine)', () => {
  test.beforeEach(async ({ page }) => {
    const klines = generateKlines({ count: 300, symbol: SYMBOL, interval: INTERVAL });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForE2EBridge(page);
  });

  for (const tool of ['horizontalLine', 'verticalLine'] as const) {
    test(`creates ${tool} on a single mousedown`, async ({ page }) => {
      await setActiveTool(page, tool);
      const rect = await getCanvasRect(page);
      const p1 = { x: rect.left + rect.width * 0.4, y: rect.top + rect.height * 0.5 };

      const before = await drawingsCount(page);
      await page.mouse.move(p1.x, p1.y);
      await page.mouse.down();
      await page.mouse.up();
      await waitForFrames(page, 3);

      expect(await drawingsCount(page)).toBe(before + 1);
      const last = await lastDrawing(page);
      expect(last?.type).toBe(tool);
    });
  }
});

test.describe('Chart drawings — pencil freeform', () => {
  test.beforeEach(async ({ page }) => {
    const klines = generateKlines({ count: 300, symbol: SYMBOL, interval: INTERVAL });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForE2EBridge(page);
  });

  test('drawing-freeform → mouseup creates a pencil drawing with multiple points', async ({ page }) => {
    await setActiveTool(page, 'pencil');
    const rect = await getCanvasRect(page);
    const start = { x: rect.left + rect.width * 0.2, y: rect.top + rect.height * 0.3 };

    const before = await drawingsCount(page);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(start.x + i * 30, start.y + i * 20, { steps: 1 });
    }
    await page.mouse.up();
    await waitForFrames(page, 3);

    expect(await drawingsCount(page)).toBe(before + 1);
    const last = await lastDrawing(page);
    expect(last?.type).toBe('pencil');
  });
});

test.describe('Chart drawings — three-point creation (channel)', () => {
  test.beforeEach(async ({ page }) => {
    const klines = generateKlines({ count: 300, symbol: SYMBOL, interval: INTERVAL });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForE2EBridge(page);
    await page.evaluate(() => {
      window.__drawingStore?.getState().setMagnetEnabled(false);
    });
  });

  test('channel completes after click-drag for the base line + a final click for width', async ({ page }) => {
    await setActiveTool(page, 'channel');
    const rect = await getCanvasRect(page);
    const p1 = { x: rect.left + rect.width * 0.25, y: rect.top + rect.height * 0.4 };
    const p2 = { x: rect.left + rect.width * 0.55, y: rect.top + rect.height * 0.5 };
    const p3 = { x: rect.left + rect.width * 0.7, y: rect.top + rect.height * 0.65 };

    const before = await drawingsCount(page);

    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 10 });
    await page.mouse.up();
    await waitForFrames(page, 3);
    expect(await drawingsCount(page)).toBe(before);

    await page.mouse.move(p3.x, p3.y, { steps: 5 });
    await page.mouse.down();
    await page.waitForFunction(
      (expectedCount) => {
        const store = window.__drawingStore?.getState();
        if (!store) return false;
        const total = Object.values(store.drawingsByKey ?? {}).reduce(
          (acc, list) => acc + (list?.length ?? 0),
          0,
        );
        return total >= expectedCount;
      },
      before + 1,
      { timeout: 5_000 },
    );

    expect(await drawingsCount(page)).toBe(before + 1);
    const last = await lastDrawing(page);
    expect(last?.type).toBe('channel');
  });
});

test.describe('Chart drawings — "stuck mouse" regressions', () => {
  test.beforeEach(async ({ page }) => {
    const klines = generateKlines({ count: 300, symbol: SYMBOL, interval: INTERVAL });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForE2EBridge(page);
  });

  test('releasing mouseup outside the canvas during drag releases the drag state', async ({ page }) => {
    await setActiveTool(page, 'horizontalLine');
    const rect = await getCanvasRect(page);
    const linePoint = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
    await page.mouse.move(linePoint.x, linePoint.y);
    await page.mouse.down();
    await page.mouse.up();
    await waitForFrames(page, 3);

    await page.mouse.move(linePoint.x, linePoint.y);
    await page.mouse.down();
    await page.mouse.up();
    await waitForFrames(page, 2);

    await page.mouse.move(linePoint.x, linePoint.y);
    await page.mouse.down();
    await page.mouse.move(linePoint.x, linePoint.y - 40, { steps: 3 });

    await page.mouse.move(linePoint.x, rect.top - 50, { steps: 3 });
    await page.mouse.up();
    await waitForFrames(page, 3);

    const beforePrice = await page.evaluate(() => {
      const list = window.__drawingStore?.getState().drawingsByKey['BTCUSDT:1h'] ?? [];
      const hl = list.find((d) => d.type === 'horizontalLine');
      return hl && 'price' in hl ? hl.price : null;
    });

    await page.mouse.move(rect.left + rect.width * 0.2, rect.top + rect.height * 0.8, { steps: 5 });
    await waitForFrames(page, 3);

    const afterPrice = await page.evaluate(() => {
      const list = window.__drawingStore?.getState().drawingsByKey['BTCUSDT:1h'] ?? [];
      const hl = list.find((d) => d.type === 'horizontalLine');
      return hl && 'price' in hl ? hl.price : null;
    });

    expect(afterPrice).toBe(beforePrice);
  });

  test('mouse leaves the canvas mid-placement → cancels pending drawing, no degenerate add', async ({ page }) => {
    await setActiveTool(page, 'line');
    const rect = await getCanvasRect(page);
    const p1 = { x: rect.left + rect.width * 0.3, y: rect.top + rect.height * 0.4 };

    const before = await drawingsCount(page);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(rect.left + rect.width / 2, rect.top - 100, { steps: 5 });
    await waitForFrames(page, 3);

    await page.mouse.up();
    await waitForFrames(page, 3);

    expect(await drawingsCount(page)).toBe(before);
  });
});

test.describe('Chart drawings — ESC reverts the active edit', () => {
  test.beforeEach(async ({ page }) => {
    const klines = generateKlines({ count: 300, symbol: SYMBOL, interval: INTERVAL });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForE2EBridge(page);
  });

  test('ESC during a drag restores the drawing to its mousedown position', async ({ page }) => {
    const seedPrice = await page.evaluate(() => {
      const store = window.__drawingStore?.getState();
      if (!store) throw new Error('drawing store missing');
      const seed = {
        id: 'esc-revert-line',
        type: 'horizontalLine',
        symbol: 'BTCUSDT',
        interval: '1h',
        visible: true,
        locked: false,
        zIndex: 0,
        createdAt: 0,
        updatedAt: 0,
        index: 50,
        price: 50_000,
      };
      store.setDrawingsForSymbol('BTCUSDT', '1h', [seed as never]);
      store.selectDrawing('esc-revert-line');
      return 50_000;
    });

    const before = await page.evaluate((id) => {
      const list = window.__drawingStore?.getState().drawingsByKey['BTCUSDT:1h'] ?? [];
      const d = list.find((x) => x.id === id);
      return d && 'price' in d ? (d as { price: number }).price : null;
    }, 'esc-revert-line');
    expect(before).toBe(seedPrice);

    const lineY = await page.evaluate((p) => {
      const mgr = window.__canvasManager;
      return mgr ? mgr.priceToY(p) : null;
    }, seedPrice);
    if (lineY === null) throw new Error('canvas manager not exposed');

    const rect = await getCanvasRect(page);
    const startX = rect.left + rect.width * 0.5;
    const startY = rect.top + lineY;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.up();
    await waitForFrames(page, 2);

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX, startY + 80, { steps: 5 });
    await waitForFrames(page, 2);

    await page.keyboard.press('Escape');
    await waitForFrames(page, 3);

    await page.mouse.up();
    await waitForFrames(page, 2);

    const after = await page.evaluate((id) => {
      const list = window.__drawingStore?.getState().drawingsByKey['BTCUSDT:1h'] ?? [];
      const d = list.find((x) => x.id === id);
      return d && 'price' in d ? (d as { price: number }).price : null;
    }, 'esc-revert-line');

    expect(after).toBe(before);
  });

  test('ESC mid-placement discards the pending drawing (no commit)', async ({ page }) => {
    await setActiveTool(page, 'line');
    const rect = await getCanvasRect(page);
    const p1 = { x: rect.left + rect.width * 0.3, y: rect.top + rect.height * 0.4 };

    const before = await drawingsCount(page);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p1.x + 80, p1.y + 40, { steps: 5 });

    await page.keyboard.press('Escape');
    await waitForFrames(page, 3);

    await page.mouse.up();
    await waitForFrames(page, 2);

    expect(await drawingsCount(page)).toBe(before);
  });
});

test.describe('Chart drawings — toolbar tool-button state', () => {
  test.beforeEach(async ({ page }) => {
    const klines = generateKlines({ count: 300, symbol: SYMBOL, interval: INTERVAL });
    await installTrpcMock(page, { klines });
    await page.goto('/');
    await waitForChartReady(page);
    await waitForE2EBridge(page);
  });

  test('clicking a drawing tool button activates the tool in the store', async ({ page }) => {
    await page.getByRole('button', { name: 'Line', exact: true }).click();
    expect(await activeTool(page)).toBe('line');

    await page.getByRole('button', { name: 'Line', exact: true }).click();
    expect(await activeTool(page)).toBeNull();
  });

  test('selecting a different tool replaces the previous one', async ({ page }) => {
    await page.getByRole('button', { name: 'Line', exact: true }).click();
    expect(await activeTool(page)).toBe('line');

    await page.getByRole('button', { name: 'Channel', exact: true }).click();
    expect(await activeTool(page)).toBe('channel');
  });
});
