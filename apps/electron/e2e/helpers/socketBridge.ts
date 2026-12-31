import type { Page } from '@playwright/test';

interface SocketTestBridgeDeclaration {
  emit: (event: string, payload: unknown) => void;
  getListenerCount: (event: string) => number;
  listEvents: () => string[];
}

interface ConnectionStoreState {
  wsConnected: boolean;
  setWsConnected: (connected: boolean) => void;
}

interface ConnectionStoreBridge {
  getState: () => ConnectionStoreState;
  setState?: (partial: Partial<ConnectionStoreState>) => void;
}

declare global {
  interface Window {
    __socketTestBridge?: SocketTestBridgeDeclaration;
    __connectionStore?: ConnectionStoreBridge;
  }
}

export const waitForSocket = async (
  page: Page,
  options: { event?: string; minListeners?: number; timeoutMs?: number } = {},
): Promise<void> => {
  const { event, minListeners = 1, timeoutMs = 10_000 } = options;
  await page.waitForFunction(
    ({ event: e, min }) => {
      if (!window.__socketTestBridge) return false;
      if (!e) return true;
      return window.__socketTestBridge.getListenerCount(e) >= min;
    },
    { event, min: minListeners },
    { timeout: timeoutMs },
  );
};

export const setWsConnected = async (page: Page, connected: boolean): Promise<void> => {
  await page.waitForFunction(() => typeof window.__connectionStore !== 'undefined', { timeout: 10_000 });
  await page.evaluate((flag) => {
    const store = window.__connectionStore;
    if (!store) throw new Error('__connectionStore not exposed (VITE_E2E_BYPASS_AUTH not set?)');
    store.getState().setWsConnected(flag);
  }, connected);
};

export const emitSocketEvent = async (
  page: Page,
  event: string,
  payload: unknown,
): Promise<void> => {
  await page.evaluate(
    ({ e, p }) => {
      if (!window.__socketTestBridge) {
        throw new Error('__socketTestBridge not exposed (VITE_E2E_BYPASS_AUTH not set, or socket not yet connected)');
      }
      window.__socketTestBridge.emit(e, p);
    },
    { e: event, p: payload },
  );
};

export const listSocketEvents = async (page: Page): Promise<string[]> => {
  return page.evaluate(() => {
    if (!window.__socketTestBridge) return [];
    return window.__socketTestBridge.listEvents();
  });
};
