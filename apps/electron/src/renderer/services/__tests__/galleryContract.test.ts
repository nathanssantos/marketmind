import { describe, expect, it } from 'vitest';
import { SETTINGS_TABS as GALLERY_SETTINGS_TABS, MODALS as GALLERY_MODALS } from '../../../../../../packages/mcp-screenshot/src/types';
import { SETTINGS_TABS as APP_SETTINGS_TABS } from '../../components/Settings/constants';

describe('Gallery / app surface contract', () => {
  it('every settings tab the gallery captures exists in the app', () => {
    const appSet = new Set(APP_SETTINGS_TABS as readonly string[]);
    const drifted = GALLERY_SETTINGS_TABS.filter((id) => !appSet.has(id));
    expect(drifted, `Gallery declares settings tabs that no longer exist in the app: ${drifted.join(', ')}.\nUpdate packages/mcp-screenshot/src/types.ts SettingsTabId / SETTINGS_TABS to match apps/electron/src/renderer/components/Settings/constants.ts SETTINGS_TABS.`).toEqual([]);
  });

  it('every app settings tab is captured by the gallery', () => {
    const gallerySet = new Set<string>(GALLERY_SETTINGS_TABS as readonly string[]);
    const missing = APP_SETTINGS_TABS.filter((id) => !gallerySet.has(id as string));
    expect(missing, `App has settings tabs the gallery doesn't capture: ${missing.join(', ')}.\nAdd them to packages/mcp-screenshot/src/types.ts SettingsTabId / SETTINGS_TABS.`).toEqual([]);
  });

  it('declares the standalone dialogs that graduated out of Settings', () => {
    expect(GALLERY_MODALS).toContain('createWallet');
    expect(GALLERY_MODALS).toContain('tradingProfiles');
  });
});
