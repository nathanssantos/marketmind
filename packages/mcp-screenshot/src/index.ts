#!/usr/bin/env node
import { defineTool, serveTools } from '@marketmind/agent-kit';
import { MODALS, SETTINGS_TABS, THEMES } from '@marketmind/agent-kit/app';
import { appUrl } from '@marketmind/agent-kit/browser';
import { z } from 'zod';
import { captureFullPage, captureGallery, captureMainScreen, captureModal, captureTab } from './capture.js';
import { session } from './session.js';

const themeInput = z.enum(THEMES).default('dark');

const allOrSome = <Ids extends readonly [string, ...string[]]>(ids: Ids) => z.union([z.literal('all'), z.array(z.enum(ids))]).optional();

const tools = [
  defineTool({
    name: 'screenshot.tab',
    description: 'Capture a Settings tab. Returns the absolute path to the PNG.',
    input: { tabId: z.enum(SETTINGS_TABS), theme: themeInput },
    run: ({ tabId, theme }) => captureTab(tabId, theme),
  }),
  defineTool({
    name: 'screenshot.modal',
    description: 'Open and capture one of the app dialogs. Returns the absolute path to the PNG.',
    input: { modalId: z.enum(MODALS), theme: themeInput },
    run: ({ modalId, theme }) => captureModal(modalId, theme),
  }),
  defineTool({
    name: 'screenshot.mainScreen',
    description: 'Close every dialog and capture the main screen. Returns the absolute path to the PNG.',
    input: { theme: themeInput },
    run: ({ theme }) => captureMainScreen(theme),
  }),
  defineTool({
    name: 'screenshot.fullPage',
    description: 'Capture whatever is currently rendered in the dev app. Useful after a custom navigation/automation step.',
    input: { label: z.string().describe('Filename label for the capture (no extension).'), theme: themeInput },
    run: ({ label, theme }) => captureFullPage(label, theme),
  }),
  defineTool({
    name: 'screenshot.gallery',
    description: 'Run a batch capture across the requested tabs/modals × themes and emit an HTML gallery for side-by-side review.',
    input: {
      tabs: allOrSome(SETTINGS_TABS).describe('Settings tabs to include. Pass "all" or a list of tab ids.'),
      modals: allOrSome(MODALS).describe('Dialogs to include. Pass "all" or a list of dialog ids.'),
      mainScreen: z.boolean().default(false).describe('Also capture the main screen.'),
      themes: z.array(z.enum(THEMES)).optional(),
    },
    run: async (input) => {
      const { sessionDir, galleryHtmlPath, captures } = await captureGallery(input);
      return { sessionDir, galleryHtmlPath, captureCount: captures.length };
    },
  }),
];

await serveTools({
  name: '@marketmind/mcp-screenshot',
  version: '1.0.0',
  tools,
  health: () => ({ baseUrl: appUrl() }),
  onShutdown: session.close,
});
