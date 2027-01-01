#!/usr/bin/env node
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

process.env.MM_MCP_VIEWPORT ??= '1920x1080';
process.env.MM_MCP_SCALE ??= '2';
process.env.MM_MCP_SCREENSHOT_DIR ??= path.join(REPO_ROOT, 'apps', 'electron', 'screenshots', 'marketing');

const { captureFullPage } = await import('../../packages/mcp-screenshot/dist/capture.js');
const { session } = await import('../../packages/mcp-screenshot/dist/session.js');
const { callStoreAction, closeAll, openModal, openSettings, setTheme, settle } = await import('../../packages/agent-kit/dist/app/index.js');

const OUT_DIR = process.env.MM_MARKETING_OUT_DIR ?? path.resolve(REPO_ROOT, '..', 'marketmind-site', 'public', 'images');
const ATTEMPTS_PER_SCENE = 2;
const TICKET_SIZE_PERCENT = 10;
const CHARTS_QUIET_MS = 3_500;
const PRICES_QUIET_MS = 1_200;
const DIALOG_QUIET_MS = 1_200;
const PALETTE_QUIET_MS = 1_800;

const DASHBOARD = '15m / 1h / 4h';
const SWING = '1h / 4h / 1d';
const TICKER_PRICES = { BTCUSDT: 67_450.5, ETHUSDT: 3_478.2, SOLUSDT: 171.4, BNBUSDT: 618.9 };

const SCENES = [
  { file: 'screenshot-0', title: 'Trading dashboard (15m / 1h / 4h)', layout: DASHBOARD },
  { file: 'screenshot-1', title: '1m / 5m / 15min layout', layout: '1m / 5m / 15min' },
  { file: 'screenshot-2', title: 'Swing (1h / 4h / 1d)', layout: SWING },
  { file: 'screenshot-3', title: 'Auto-Trading layout', layout: 'Auto-Trading' },
  { file: 'screenshot-5', title: 'Trading profiles dialog', layout: DASHBOARD, dialog: (page) => openModal(page, 'tradingProfiles') },
  { file: 'screenshot-6', title: 'Market Indicators layout', layout: 'Market Indicators' },
  {
    file: 'screenshot-8',
    title: 'Wallets dialog',
    layout: DASHBOARD,
    dialog: (page) => callStoreAction(page, 'uiStore', 'setWalletsDialogOpen', true),
  },
  { file: 'screenshot-9', title: 'Trading dashboard — light theme', layout: DASHBOARD, theme: 'light' },
  { file: 'screenshot-10', title: 'Market Indicators — light theme', layout: 'Market Indicators', theme: 'light' },
  { file: 'screenshot-11', title: 'Swing layout — Classic B&W chart palette', layout: SWING, palette: 'classic' },
  { file: 'screenshot-12', title: 'Settings — Chart palette config', layout: DASHBOARD, dialog: (page) => openSettings(page, 'chart') },
];

const choosePalette = async (page, paletteId) => {
  await openSettings(page, 'chart');
  await page.getByTestId(`chart-palette-${paletteId}`).click();
  await closeAll(page);
  await settle(page, PALETTE_QUIET_MS);
};

const pinPrices = async (page) => {
  await page.evaluate((prices) => {
    const { updatePrice } = window.__priceStore.getState();
    for (const [symbol, price] of Object.entries(prices)) updatePrice(symbol, price);
  }, TICKER_PRICES);
  await settle(page, PRICES_QUIET_MS);
};

const fillOrderBook = async (page) => {
  await page.evaluate(() => {
    const LEVELS = 14;
    const EXPENSIVE_PRICE = 1_000;
    const CHEAP_PRICE = 10;
    const symbol = window.__layoutStore.getState().getActiveTab()?.symbol ?? 'BTCUSDT';
    const middle = window.__priceStore.getState().getPrice(symbol);
    const tickOf = (price) => {
      if (price > EXPENSIVE_PRICE) return 5;
      return price > CHEAP_PRICE ? 0.05 : 0.001;
    };
    const tick = tickOf(middle);
    const quantityAt = (level) => Number((0.4 + 2 * (1 + Math.sin(middle + level * level))).toFixed(3));
    const sideOf = (direction) =>
      Array.from({ length: LEVELS }, (_, index) => ({
        price: Number((middle + direction * tick * (index + 1)).toFixed(2)),
        quantity: quantityAt(direction * (index + 1)),
      }));
    window.__socketTestBridge.emit('depth:update', { symbol, bids: sideOf(-1), asks: sideOf(1), lastUpdateId: 1, timestamp: 0 });
    window.__socketTestBridge.emit('orderFlowMetrics:update', {
      cvd: 1240.5,
      imbalanceRatio: 1.18,
      microprice: Number((middle + tick * 0.3).toFixed(2)),
      spread: tick * 1.6,
      spreadPercent: 0.012,
      largeBuyVol: 32.4,
      largeSellVol: 27.1,
      absorptionScore: 0.62,
      exhaustionScore: 0.34,
      timestamp: 0,
    });
  });
  await settle(page);
};

const showLayout = async (page, layoutName) => {
  const layoutId = await page.evaluate(
    (name) => window.__layoutStore.getState().layoutPresets.find((preset) => preset.name === name)?.id,
    layoutName,
  );
  if (!layoutId) throw new Error(`layout "${layoutName}" not found`);
  await callStoreAction(page, 'layoutStore', 'setActiveLayout', layoutId);
  await callStoreAction(page, 'quickTradeStore', 'setSizePercent', TICKET_SIZE_PERCENT);
  await settle(page, CHARTS_QUIET_MS);
  await pinPrices(page);
  await fillOrderBook(page);
};

const showDialog = async (page, open) => {
  await open(page);
  await settle(page, DIALOG_QUIET_MS);
  await page.evaluate(() => document.activeElement?.blur());
};

const captureScene = async ({ file, layout, theme = 'dark', palette, dialog }) => {
  const page = await session.page();
  await setTheme(page, theme);
  if (palette) await choosePalette(page, palette);
  await showLayout(page, layout);
  if (dialog) await showDialog(page, dialog);
  const capture = await captureFullPage(file, theme);
  await copyFile(capture.path, path.join(OUT_DIR, `${file}.png`));
};

const captureWithRetry = async (scene, attempt = 1) => {
  try {
    await captureScene(scene);
  } catch (error) {
    if (attempt === ATTEMPTS_PER_SCENE) throw error;
    console.log(`  attempt ${attempt} failed: ${error.message}`);
    await session.close();
    await captureWithRetry(scene, attempt + 1);
  }
};

await mkdir(OUT_DIR, { recursive: true });
for (const scene of SCENES) {
  console.log(scene.title);
  await captureWithRetry(scene);
  await session.close();
}
console.log(`${SCENES.length} screenshots written to ${OUT_DIR}`);
