import type { WebContents, WebPreferences } from 'electron';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { rendererBackendArgument } from './rendererBackendArgument';

const MAIN_BUNDLE_DIR = dirname(fileURLToPath(import.meta.url));

interface RendererTarget {
  baseUrl: string;
  backendUrl: string;
}

let target: RendererTarget | null = null;

export const setRendererTarget = (nextTarget: RendererTarget): void => {
  target = nextTarget;
};

export const rendererUrl = (hash: string): string => {
  if (!target) throw new Error('No renderer URL: the app started without a dev server, an external backend or the embedded stack');
  return `${target.baseUrl}/${hash}`;
};

export const rendererWebPreferences = (): WebPreferences => ({
  preload: join(MAIN_BUNDLE_DIR, '../preload/preload.mjs'),
  nodeIntegration: false,
  contextIsolation: true,
  backgroundThrottling: false,
  enableWebSQL: false,
  webgl: true,
  spellcheck: false,
  autoplayPolicy: 'user-gesture-required',
  sandbox: true,
  v8CacheOptions: 'code',
  additionalArguments: target?.backendUrl ? [rendererBackendArgument(target.backendUrl)] : [],
});

export const toggleDevToolsOnShortcut = (webContents: WebContents): void => {
  webContents.on('before-input-event', (_event, input) => {
    if (input.key === 'F12' || (input.key === 'I' && (input.meta || input.control) && input.shift)) {
      webContents.toggleDevTools();
    }
  });
};
