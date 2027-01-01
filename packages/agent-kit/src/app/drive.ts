import type { Page } from 'playwright';
import type { GlobalAction, ModalId, SettingsTabId, StoreId, Theme } from './contract.js';

const SETTLE_QUIET_MS = 300;
const SETTLE_LIMIT_MS = 3_000;
const LAYOUT_QUIET_MS = 800;
const ELEMENT_TIMEOUT_MS = 5_000;

type AppFunction = (...args: unknown[]) => unknown;

export const settle = async (page: Page, quietMs = SETTLE_QUIET_MS): Promise<void> => {
  await page.evaluate(
    ({ quiet, limit }) =>
      new Promise<void>((resolve) => {
        const finish = (): void => {
          observer.disconnect();
          clearTimeout(quietTimer);
          clearTimeout(limitTimer);
          resolve();
        };
        const observer = new MutationObserver(() => {
          clearTimeout(quietTimer);
          quietTimer = setTimeout(finish, quiet);
        });
        let quietTimer = setTimeout(finish, quiet);
        const limitTimer = setTimeout(finish, limit);
        observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      }),
    { quiet: quietMs, limit: Math.max(quietMs, SETTLE_LIMIT_MS) },
  );
};

export const callGlobalAction = async (page: Page, action: GlobalAction, ...args: unknown[]): Promise<void> => {
  await page.evaluate(
    ({ name, values }) => {
      const actions = (window as unknown as { __globalActions: Record<string, AppFunction> }).__globalActions;
      actions[name]?.(...values);
    },
    { name: action, values: args },
  );
};

export const callStoreAction = async (page: Page, storeId: StoreId, action: string, ...args: unknown[]): Promise<void> => {
  await page.evaluate(
    ({ key, name, values }) => {
      const stores = window as unknown as Record<string, { getState: () => Record<string, unknown> } | undefined>;
      const state = stores[key]?.getState();
      if (!state) throw new Error(`store '${key}' is not exposed (run the renderer with VITE_E2E_BYPASS_AUTH=true)`);
      const run = state[name];
      if (typeof run !== 'function') throw new Error(`action '${name}' does not exist on '${key}'`);
      (run as AppFunction)(...values);
    },
    { key: `__${storeId}`, name: action, values: args },
  );
};

export const readStore = (page: Page, storeId: StoreId): Promise<unknown> =>
  page.evaluate((key) => {
    const stores = window as unknown as Record<string, { getState: () => unknown } | undefined>;
    const store = stores[key];
    if (!store) throw new Error(`store '${key}' is not exposed (run the renderer with VITE_E2E_BYPASS_AUTH=true)`);
    const text = JSON.stringify(store.getState(), (_field, value: unknown) => {
      if (typeof value === 'function') return undefined;
      return value instanceof Map || value instanceof Set ? [...value] : value;
    });
    return JSON.parse(text) as unknown;
  }, `__${storeId}`);

export const closeAll = async (page: Page): Promise<void> => {
  await callGlobalAction(page, 'closeAll');
  await page.keyboard.press('Escape');
  await settle(page);
};

export const openSettings = async (page: Page, tab?: SettingsTabId): Promise<void> => {
  await callGlobalAction(page, 'openSettings', tab);
  const content = page.getByTestId('settings-content');
  await content.waitFor({ timeout: ELEMENT_TIMEOUT_MS });
  await content.getByRole('progressbar').first().waitFor({ state: 'detached', timeout: ELEMENT_TIMEOUT_MS });
  await settle(page);
};

export const setTheme = async (page: Page, theme: Theme): Promise<void> => {
  await page.evaluate((mode) => {
    (window as unknown as { __setColorMode: (value: string) => void }).__setColorMode(mode);
  }, theme);
  await page.locator(`html.${theme}`).waitFor({ timeout: ELEMENT_TIMEOUT_MS });
  await settle(page);
};

const showLayoutWithPanel = async (page: Page, panelKind: string): Promise<void> => {
  const layoutId = await page.evaluate((kind) => {
    interface LayoutState {
      layoutPresets: { id: string; grid: { kind: string }[] }[];
    }
    const { __layoutStore: store } = window as unknown as { __layoutStore: { getState: () => LayoutState } };
    return store.getState().layoutPresets.find((preset) => preset.grid.some((panel) => panel.kind === kind))?.id;
  }, panelKind);
  if (layoutId === undefined) throw new Error(`no layout has the '${panelKind}' panel`);
  await callStoreAction(page, 'layoutStore', 'setActiveLayout', layoutId);
  await settle(page, LAYOUT_QUIET_MS);
};

const clickTrigger = (page: Page, testId: string): Promise<void> => page.getByTestId(testId).first().click({ timeout: ELEMENT_TIMEOUT_MS });

const MODAL_OPENERS: Record<ModalId, (page: Page) => Promise<void>> = {
  settings: (page) => openSettings(page, 'account'),
  orders: (page) => callStoreAction(page, 'uiStore', 'setOrdersDialogOpen', true),
  backtest: (page) => callStoreAction(page, 'backtestDialogStore', 'openBacktest'),
  screener: (page) => callStoreAction(page, 'screenerStore', 'setScreenerOpen', true),
  analytics: (page) => callStoreAction(page, 'uiStore', 'setAnalyticsOpen', true),
  tradingProfiles: (page) => callStoreAction(page, 'uiStore', 'setTradingProfilesDialogOpen', true),
  createWallet: async (page) => {
    await callStoreAction(page, 'uiStore', 'setWalletsDialogOpen', true);
    await clickTrigger(page, 'wallet-create-trigger');
  },
  importProfile: async (page) => {
    await callStoreAction(page, 'uiStore', 'setTradingProfilesDialogOpen', true);
    await clickTrigger(page, 'profile-import-trigger');
  },
  addWatcher: async (page) => {
    await openSettings(page, 'autoTrading');
    await clickTrigger(page, 'trigger-add-watcher');
  },
  startWatchers: async (page) => {
    await showLayoutWithPanel(page, 'watchers');
    await clickTrigger(page, 'trigger-start-watchers');
  },
};

export const openModal = async (page: Page, modalId: ModalId): Promise<void> => {
  await MODAL_OPENERS[modalId](page);
  await settle(page);
};
