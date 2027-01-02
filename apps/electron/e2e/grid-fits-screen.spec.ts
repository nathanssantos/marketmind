import { expect, test, type Page } from '@playwright/test';
import { generateKlines } from './helpers/klineFixtures';
import { installTrpcMock } from './helpers/trpcMock';
import { waitForChartReady } from './helpers/chartTestSetup';

const WIDTH = 1600;
const SCREEN_HEIGHTS = [760, 1380];

const readEdges = (page: Page) => page.evaluate(() => {
  const grid = document.querySelector('.grid--locked')?.getBoundingClientRect();
  const rectOf = (kind: string) =>
    document.querySelector(`[data-panel-kind="${kind}"]`)?.closest('.react-grid-item')?.getBoundingClientRect();
  const ticket = rectOf('ticket');
  const positions = rectOf('positions');
  if (!grid || !ticket || !positions) return null;
  return { ticketToBottom: Math.round(grid.bottom - ticket.bottom), isListBelowTheScreen: positions.top >= grid.bottom };
});

test.describe('the first screen of a layout', () => {
  test('ends at the bottom of the window on a short and on a tall screen', async ({ page }) => {
    await installTrpcMock(page, { klines: generateKlines({ count: 300, symbol: 'BTCUSDT', interval: '1h' }) });
    await page.goto('/');
    await waitForChartReady(page);

    for (const height of SCREEN_HEIGHTS) {
      await page.setViewportSize({ width: WIDTH, height });
      await expect.poll(() => readEdges(page)).toEqual({ ticketToBottom: 0, isListBelowTheScreen: true });
    }
  });
});
