import {
  callGlobalAction,
  callStoreAction,
  type GlobalAction,
  settle,
  STORE_DISPATCH_ALLOWLIST,
  type StoreId,
} from '@marketmind/agent-kit/app';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { session } from './session.js';

const DEFAULT_WAIT_TIMEOUT_MS = 10_000;
const DEFAULT_SCREENSHOT_DIR = 'apps/electron/screenshots';

interface Done {
  ok: true;
}

const DONE: Done = { ok: true };

export const runGlobalAction = async (action: GlobalAction, ...args: unknown[]): Promise<Done> => {
  const page = await session.page();
  await callGlobalAction(page, action, ...args);
  await settle(page);
  return DONE;
};

export const toggleIndicator = async (instanceId: string): Promise<Done> => {
  await callStoreAction(await session.page(), 'indicatorStore', 'toggleInstanceVisible', instanceId);
  return DONE;
};

export const dispatchStore = async (storeId: StoreId, action: string, payload?: unknown): Promise<Done> => {
  if (!STORE_DISPATCH_ALLOWLIST[storeId]?.includes(action)) {
    throw new Error(`dispatch '${storeId}.${action}' not allowed (see STORE_DISPATCH_ALLOWLIST)`);
  }
  const args = payload === undefined ? [] : [payload].flat();
  await callStoreAction(await session.page(), storeId, action, ...args);
  return DONE;
};

export interface WaitTarget {
  selector?: string;
  text?: string;
  timeoutMs?: number;
}

export const waitFor = async ({ selector, text, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS }: WaitTarget): Promise<Done> => {
  if (!selector && !text) throw new Error('waitFor requires selector or text');
  const page = await session.page();
  const target = selector ? page.locator(selector) : page.getByText(text ?? '');
  await target.first().waitFor({ timeout: timeoutMs });
  return DONE;
};

export const takeScreenshot = async (label: string): Promise<{ path: string }> => {
  const directory = process.env.MM_MCP_APP_SCREENSHOT_DIR ?? path.resolve(DEFAULT_SCREENSHOT_DIR);
  await mkdir(directory, { recursive: true });
  const takenAt = new Date().toISOString().replaceAll(/[:.]/g, '-');
  const file = path.join(directory, `${label}__${takenAt}.png`);
  await (await session.page()).screenshot({ path: file });
  return { path: file };
};
