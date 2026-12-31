import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';

const DEFAULT_APP_URL = 'http://localhost:5174';
const IDLE_RESTART_MS = 1_800_000; // 30 min
const APP_READY_TIMEOUT_MS = 30_000;

export const appUrl = (): string => process.env.MM_MCP_BASE_URL ?? DEFAULT_APP_URL;

export interface BrowserSessionOptions {
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  restartAfterUses: number;
  prepare?: (context: BrowserContext) => Promise<void>;
}

export interface BrowserSession {
  page: () => Promise<Page>;
  close: () => Promise<void>;
}

interface OpenBrowser {
  browser: Browser;
  page: Page;
}

const openApp = async ({ viewport, deviceScaleFactor, prepare }: BrowserSessionOptions): Promise<OpenBrowser> => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport, deviceScaleFactor });
  await prepare?.(context);
  const page = await context.newPage();
  await page.goto(appUrl(), { waitUntil: 'networkidle' });
  await page.waitForFunction(() => '__globalActions' in window && '__setColorMode' in window, undefined, {
    timeout: APP_READY_TIMEOUT_MS,
  });
  return { browser, page };
};

export const createBrowserSession = (options: BrowserSessionOptions): BrowserSession => {
  let opened: Promise<OpenBrowser> | null = null;
  let uses = 0;
  let lastUsedAt = 0;

  const close = async (): Promise<void> => {
    const closing = opened;
    opened = null;
    uses = 0;
    await closing?.then(({ browser }) => browser.close()).catch(() => undefined);
  };

  const isWornOut = (): boolean => uses >= options.restartAfterUses || Date.now() - lastUsedAt > IDLE_RESTART_MS;

  return {
    close,
    page: async () => {
      if (opened && isWornOut()) await close();
      opened ??= openApp(options);
      uses += 1;
      lastUsedAt = Date.now();
      try {
        return (await opened).page;
      } catch (error) {
        opened = null;
        throw error;
      }
    },
  };
};
