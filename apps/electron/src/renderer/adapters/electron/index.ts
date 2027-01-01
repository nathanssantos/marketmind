import type { ElectronAPI } from '@main/preload';
import type { PlatformAdapter } from '../types';

export const createElectronAdapter = (bridge: ElectronAPI): PlatformAdapter => ({
  update: { isSupported: () => true, ...bridge.update },
  notification: bridge.notification,
  window: bridge.window,
  zoom: bridge.zoom,
  platform: 'electron',
});
