import type { PlatformAdapter } from './types';
import { createElectronAdapter } from './electron';

let cachedAdapter: PlatformAdapter | null = null;

export const createPlatformAdapter = async (): Promise<PlatformAdapter> => {
  if (cachedAdapter) return cachedAdapter;

  const bridge = window.electron;
  if (bridge) {
    cachedAdapter = createElectronAdapter(bridge);
  } else {
    const { createWebAdapter } = await import('./web');
    cachedAdapter = createWebAdapter();
  }

  return cachedAdapter;
};
