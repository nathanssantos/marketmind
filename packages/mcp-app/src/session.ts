import { createBrowserSession } from '@marketmind/agent-kit/browser';

const RESTART_AFTER_ACTIONS = 200;

export const session = createBrowserSession({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  restartAfterUses: RESTART_AFTER_ACTIONS,
});
