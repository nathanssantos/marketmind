import { _electron, type BrowserContext, type ElectronApplication, type Page } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUserDataDir, removeUserDataDir } from './embedded-launch';

const HERE = dirname(fileURLToPath(import.meta.url));
const ELECTRON_ROOT = resolve(HERE, '../..');
const MAIN_ENTRY = resolve(ELECTRON_ROOT, 'dist-electron/main/index.js');
const WEB_PORT = Number(process.env.PLAYWRIGHT_WEB_PORT ?? 5173);
const DEV_SERVER_URL = `http://localhost:${WEB_PORT}`;

export interface LaunchedApp {
  app: ElectronApplication;
  window: Page;
  devServerUrl: string;
  userDataDir: string;
}

interface LaunchAppOptions {
  setupContext?: (context: BrowserContext) => Promise<void>;
}

export const launchApp = async (options: LaunchAppOptions = {}): Promise<LaunchedApp> => {
  const userDataDir = createUserDataDir();
  const app = await _electron.launch({
    args: [MAIN_ENTRY],
    env: {
      ...process.env,
      VITE_E2E_BYPASS_AUTH: 'true',
      VITE_DEV_SERVER_URL: DEV_SERVER_URL,
      NODE_ENV: 'test',
      MM_USER_DATA_DIR: userDataDir,
    },
  });

  if (options.setupContext) {
    await options.setupContext(app.context());
  }

  const window = await app.firstWindow();
  await window.waitForLoadState('domcontentloaded');
  return { app, window, devServerUrl: DEV_SERVER_URL, userDataDir };
};

export const closeApp = async ({ app, userDataDir }: LaunchedApp): Promise<void> => {
  await app.close();
  removeUserDataDir(userDataDir);
};
