import { closeAll, MODALS, type ModalId, openModal, openSettings, setTheme, SETTINGS_TABS, type SettingsTabId, type Theme } from '@marketmind/agent-kit/app';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import { type Capture, renderGallery } from './gallery.js';
import { session } from './session.js';

const DEFAULT_SCREENSHOT_DIR = 'apps/electron/screenshots';
const MAIN_SCREEN_LABEL = 'main-screen';
const GALLERY_THEMES: Theme[] = ['dark', 'light'];

const sessionDir = path.join(
  process.env.MM_MCP_SCREENSHOT_DIR ?? path.resolve(DEFAULT_SCREENSHOT_DIR),
  new Date().toISOString().replaceAll(/[:.]/g, '-'),
);

interface CaptureRequest {
  label: string;
  theme: Theme;
  show?: (page: Page) => Promise<void>;
}

const capture = async ({ label, theme, show }: CaptureRequest): Promise<Capture> => {
  const page = await session.page();
  await setTheme(page, theme);
  await show?.(page);
  await mkdir(sessionDir, { recursive: true });
  const file = path.join(sessionDir, `${label}__${theme}.png`);
  await page.screenshot({ path: file, animations: 'disabled' });
  return { label, path: file, theme };
};

export const captureTab = (tabId: SettingsTabId, theme: Theme): Promise<Capture> =>
  capture({
    label: `settings-${tabId}`,
    theme,
    show: async (page) => {
      await closeAll(page);
      await openSettings(page, tabId);
    },
  });

export const captureModal = (modalId: ModalId, theme: Theme): Promise<Capture> =>
  capture({
    label: `modal-${modalId}`,
    theme,
    show: async (page) => {
      await closeAll(page);
      await openModal(page, modalId);
    },
  });

export const captureMainScreen = (theme: Theme): Promise<Capture> => capture({ label: MAIN_SCREEN_LABEL, theme, show: closeAll });

export const captureFullPage = (label: string, theme: Theme): Promise<Capture> => capture({ label, theme });

export interface GalleryOptions {
  tabs?: 'all' | SettingsTabId[];
  modals?: 'all' | ModalId[];
  mainScreen?: boolean;
  themes?: Theme[];
}

export interface Gallery {
  sessionDir: string;
  captures: Capture[];
  galleryHtmlPath: string;
}

const chosen = <Id>(choice: 'all' | Id[] | undefined, all: readonly Id[]): readonly Id[] => (choice === 'all' ? all : (choice ?? []));

export const captureGallery = async ({ tabs, modals, mainScreen = false, themes = GALLERY_THEMES }: GalleryOptions): Promise<Gallery> => {
  const captures: Capture[] = [];
  for (const theme of themes) {
    await session.close();
    for (const tabId of chosen(tabs, SETTINGS_TABS)) captures.push(await captureTab(tabId, theme));
    for (const modalId of chosen(modals, MODALS)) captures.push(await captureModal(modalId, theme));
    if (mainScreen) captures.push(await captureMainScreen(theme));
  }
  await mkdir(sessionDir, { recursive: true });
  const galleryHtmlPath = path.join(sessionDir, 'gallery.html');
  await writeFile(galleryHtmlPath, renderGallery(captures), 'utf8');
  return { sessionDir, captures, galleryHtmlPath };
};
