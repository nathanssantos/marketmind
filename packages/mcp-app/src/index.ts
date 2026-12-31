#!/usr/bin/env node
import { defineTool, serveTools } from '@marketmind/agent-kit';
import {
  closeAll,
  MARKET_TYPES,
  MODALS,
  openModal,
  openSettings,
  readStore,
  setTheme,
  SETTINGS_TABS,
  STORES,
  THEMES,
} from '@marketmind/agent-kit/app';
import { appUrl } from '@marketmind/agent-kit/browser';
import { z } from 'zod';
import { dispatchStore, runGlobalAction, takeScreenshot, toggleIndicator, waitFor } from './actions.js';
import { session } from './session.js';

const ACTION_TIMEOUT_MS = 5_000;

const tools = [
  defineTool({
    name: 'app.openSettings',
    description: 'Open the Settings dialog. Optionally targets a specific tab.',
    input: { tab: z.enum(SETTINGS_TABS).optional() },
    run: async ({ tab }) => {
      await openSettings(await session.page(), tab);
      return { ok: true };
    },
  }),
  defineTool({
    name: 'app.closeAll',
    description: 'Close every open dialog, Settings included — useful before driving a new flow.',
    input: {},
    run: async () => {
      await closeAll(await session.page());
      return { ok: true };
    },
  }),
  defineTool({
    name: 'app.openModal',
    description: 'Open one of the named dialogs.',
    input: { modalId: z.enum(MODALS) },
    run: async ({ modalId }) => {
      await openModal(await session.page(), modalId);
      return { ok: true, modalId };
    },
  }),
  defineTool({
    name: 'app.navigateToSymbol',
    description: 'Navigate the chart to a specific symbol. Optionally specify market type.',
    input: { symbol: z.string(), marketType: z.enum(MARKET_TYPES).optional() },
    run: ({ symbol, marketType }) => runGlobalAction('navigateToSymbol', symbol, marketType),
  }),
  defineTool({
    name: 'app.setTimeframe',
    description: 'Change the chart timeframe (e.g. "1m", "5m", "1h", "1d").',
    input: { timeframe: z.string() },
    run: ({ timeframe }) => runGlobalAction('setTimeframe', timeframe),
  }),
  defineTool({
    name: 'app.setChartType',
    description: 'Change the chart type ("candle", "heikinAshi", "line", etc.).',
    input: { chartType: z.string() },
    run: ({ chartType }) => runGlobalAction('setChartType', chartType),
  }),
  defineTool({
    name: 'app.setMarketType',
    description: 'Switch between SPOT and FUTURES market mode.',
    input: { marketType: z.enum(MARKET_TYPES) },
    run: ({ marketType }) => runGlobalAction('setMarketType', marketType),
  }),
  defineTool({
    name: 'app.applyTheme',
    description: 'Switch between light and dark color modes.',
    input: { theme: z.enum(THEMES) },
    run: async ({ theme }) => {
      await setTheme(await session.page(), theme);
      return { ok: true, theme };
    },
  }),
  defineTool({
    name: 'app.toggleIndicator',
    description: 'Toggle visibility of a chart indicator instance by id.',
    input: { instanceId: z.string() },
    run: ({ instanceId }) => toggleIndicator(instanceId),
  }),
  defineTool({
    name: 'app.click',
    description: 'Escape hatch — Playwright click on a CSS selector.',
    input: { selector: z.string() },
    run: async ({ selector }) => {
      await (await session.page()).click(selector, { timeout: ACTION_TIMEOUT_MS });
      return { ok: true, selector };
    },
  }),
  defineTool({
    name: 'app.fill',
    description: 'Escape hatch — Playwright fill on a CSS selector.',
    input: { selector: z.string(), value: z.string() },
    run: async ({ selector, value }) => {
      await (await session.page()).fill(selector, value, { timeout: ACTION_TIMEOUT_MS });
      return { ok: true, selector };
    },
  }),
  defineTool({
    name: 'app.waitFor',
    description: 'Wait until a selector or text appears in the page (default 10s).',
    input: { selector: z.string().optional(), text: z.string().optional(), timeoutMs: z.number().optional() },
    run: waitFor,
  }),
  defineTool({
    name: 'app.takeScreenshot',
    description: 'Take a screenshot of whatever is currently rendered.',
    input: { label: z.string() },
    run: ({ label }) => takeScreenshot(label),
  }),
  defineTool({
    name: 'app.inspectStore',
    description: 'Read state from a renderer Zustand store. Read-only — functions are left out.',
    input: { storeId: z.enum(STORES) },
    run: async ({ storeId }) => readStore(await session.page(), storeId),
  }),
  defineTool({
    name: 'app.dispatchStore',
    description: 'Dispatch an allowlisted action on a renderer Zustand store. Anything outside STORE_DISPATCH_ALLOWLIST is rejected.',
    input: { storeId: z.enum(STORES), action: z.string(), payload: z.unknown().optional() },
    run: ({ storeId, action, payload }) => dispatchStore(storeId, action, payload),
  }),
];

await serveTools({
  name: '@marketmind/mcp-app',
  version: '1.0.0',
  tools,
  health: () => ({ baseUrl: appUrl() }),
  onShutdown: session.close,
});
