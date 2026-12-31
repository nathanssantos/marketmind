import type { MarketType } from '@marketmind/types';
import { test, expect, type Page } from '@playwright/test';
import { generateKlines } from './helpers/klineFixtures';
import { installTrpcMock } from './helpers/trpcMock';
import { waitForChartReady, waitForE2EBridge, waitForFrames } from './helpers/chartTestSetup';
import { emitSocketEvent, setWsConnected, waitForSocket } from './helpers/socketBridge';

interface SymbolTabSeed {
  symbol: string;
  marketType: MarketType;
  open: number;
  lastPrice: number;
}

const SEEDS: SymbolTabSeed[] = [
  { symbol: 'BTCUSDT', marketType: 'FUTURES', open: 50_000, lastPrice: 49_500 },
  { symbol: 'ETHUSDT', marketType: 'FUTURES', open: 3_000, lastPrice: 3_030 },
  { symbol: 'SOLUSDT', marketType: 'FUTURES', open: 100, lastPrice: 100.5 },
];

const seedSymbolTabs = async (page: Page, seeds: SymbolTabSeed[]): Promise<void> => {
  await page.waitForFunction(() => typeof window.__layoutStore !== 'undefined', { timeout: 10_000 });
  await page.evaluate((tabs) => {
    const store = window.__layoutStore;
    if (!store) throw new Error('__layoutStore not exposed');
    store.setState({
      symbolTabs: tabs.map((t, i) => ({
        id: i === 0 ? 'default' : `tab-${i}`,
        symbol: t.symbol,
        marketType: t.marketType,
        activeLayoutId: 'single',
        order: i,
      })),
      activeSymbolTabId: 'default',
    });
  }, seeds.map((s) => ({ symbol: s.symbol, marketType: s.marketType })));
};

const readBadgeText = async (page: Page, symbol: string): Promise<string> => {
  return page.getByTestId(`tab-pct-${symbol}`).innerText();
};

const WALLET = {
  id: 'e2e-wallet',
  userId: 'e2e-user',
  name: 'E2E Wallet',
  walletType: 'live',
  marketType: 'FUTURES',
  currentBalance: '1000',
  totalDeposits: '1000',
  totalWithdrawals: '0',
  isActive: true,
  currency: 'USDT',
  exchange: 'BINANCE',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const badgePercent = (page: Page, symbol: string) => async (): Promise<number> =>
  parseFloat((await readBadgeText(page, symbol)).replace(/[%+]/g, ''));

const BADGE_POLL = { timeout: 5_000, intervals: [100, 200, 400] };

test.describe('SymbolTabBar — daily-change badges update from socket price:update events', () => {
  test.beforeEach(async ({ page }) => {
    const klines = generateKlines({ count: 300, symbol: 'BTCUSDT', interval: '1h' });

    await installTrpcMock(page, {
      klines,
      overrides: {
        'wallet.list': () => [WALLET],
        'wallet.listActive': () => [WALLET],
        'ticker.getDailyBatch': (input: unknown) => {
          const requested = (input as { symbols?: string[] })?.symbols ?? [];
          return SEEDS
            .filter((s) => requested.includes(s.symbol))
            .map((s) => ({
              symbol: s.symbol,
              dailyOpen: s.open,
              lastPrice: s.lastPrice,
              openTime: Date.now() - 6 * 60 * 60 * 1000,
            }));
        },
      },
    });

    await page.goto('/');
    await waitForChartReady(page);
    await waitForE2EBridge(page);
    await seedSymbolTabs(page, SEEDS);
    await setWsConnected(page, true);
    await waitForSocket(page, { event: 'price:update' });
    await waitForFrames(page, 5);
  });

  test('initial percentages render from REST snapshot for non-active tabs', async ({ page }) => {
    await expect.poll(badgePercent(page, 'ETHUSDT'), BADGE_POLL).toBeCloseTo(1.0, 1);
    await expect.poll(badgePercent(page, 'SOLUSDT'), BADGE_POLL).toBeCloseTo(0.5, 1);
  });

  test('non-active tab badges update when price:update arrives via socket', async ({ page }) => {
    await expect.poll(badgePercent(page, 'ETHUSDT'), BADGE_POLL).toBeCloseTo(1.0, 1);
    await expect.poll(badgePercent(page, 'SOLUSDT'), BADGE_POLL).toBeCloseTo(0.5, 1);

    await emitSocketEvent(page, 'price:update', { symbol: 'ETHUSDT', price: 3_060, timestamp: Date.now() });
    await emitSocketEvent(page, 'price:update', { symbol: 'SOLUSDT', price: 95, timestamp: Date.now() });

    await expect.poll(badgePercent(page, 'ETHUSDT'), BADGE_POLL).toBeCloseTo(2.0, 1);
    await expect.poll(badgePercent(page, 'SOLUSDT'), BADGE_POLL).toBeCloseTo(-5.0, 1);
  });

  test('non-active tabs in a multi-symbol price:update burst all update independently', async ({ page }) => {
    await expect.poll(badgePercent(page, 'ETHUSDT'), BADGE_POLL).toBeCloseTo(1.0, 1);
    await expect.poll(badgePercent(page, 'SOLUSDT'), BADGE_POLL).toBeCloseTo(0.5, 1);

    await emitSocketEvent(page, 'price:update', { symbol: 'BTCUSDT', price: 50_500, timestamp: Date.now() });
    await emitSocketEvent(page, 'price:update', { symbol: 'ETHUSDT', price: 3_090, timestamp: Date.now() });
    await emitSocketEvent(page, 'price:update', { symbol: 'SOLUSDT', price: 102, timestamp: Date.now() });

    await expect.poll(badgePercent(page, 'ETHUSDT'), BADGE_POLL).toBeCloseTo(3.0, 1);
    await expect.poll(badgePercent(page, 'SOLUSDT'), BADGE_POLL).toBeCloseTo(2.0, 1);
  });

  test('subsequent price:update events keep updating the badge over time', async ({ page }) => {
    await emitSocketEvent(page, 'price:update', { symbol: 'ETHUSDT', price: 3_060, timestamp: Date.now() });
    await expect.poll(badgePercent(page, 'ETHUSDT'), BADGE_POLL).toBeCloseTo(2.0, 1);

    await emitSocketEvent(page, 'price:update', { symbol: 'ETHUSDT', price: 3_090, timestamp: Date.now() });
    await expect.poll(badgePercent(page, 'ETHUSDT'), BADGE_POLL).toBeCloseTo(3.0, 1);

    await emitSocketEvent(page, 'price:update', { symbol: 'ETHUSDT', price: 2_970, timestamp: Date.now() });
    await expect.poll(badgePercent(page, 'ETHUSDT'), BADGE_POLL).toBeCloseTo(-1.0, 1);
  });
});
