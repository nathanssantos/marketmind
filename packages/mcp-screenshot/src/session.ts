import { createBrowserSession } from '@marketmind/agent-kit/browser';
import type { BrowserContext } from 'playwright';
import { installVisualFixtures } from './trpcMock.js';

const RESTART_AFTER_CAPTURES = 50;
const DEFAULT_VIEWPORT = { width: 1920, height: 1080 };
const DEFAULT_SCALE = '2';

const viewportFrom = (setting = ''): { width: number; height: number } => {
  const [, width, height] = /^(\d+)x(\d+)$/.exec(setting) ?? [];
  return width && height ? { width: Number(width), height: Number(height) } : DEFAULT_VIEWPORT;
};

const removeMotion = (context: BrowserContext): Promise<unknown> =>
  context.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = `*, *::before, *::after {
      animation-duration: 0s !important;
      animation-delay: 0s !important;
      transition-duration: 0s !important;
      transition-delay: 0s !important;
    }`;
    document.addEventListener('DOMContentLoaded', () => document.head.append(style));
  });

export const session = createBrowserSession({
  viewport: viewportFrom(process.env.MM_MCP_VIEWPORT),
  deviceScaleFactor: Number.parseFloat(process.env.MM_MCP_SCALE ?? DEFAULT_SCALE),
  restartAfterUses: RESTART_AFTER_CAPTURES,
  prepare: async (context) => {
    if (process.env.MM_MCP_FIXTURES !== 'false') await installVisualFixtures(context);
    await removeMotion(context);
  },
});
