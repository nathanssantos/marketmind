import '@testing-library/jest-dom';
import { vi } from 'vitest';
import packageJson from '../../package.json';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: {
      language: 'en',
      changeLanguage: vi.fn(),
    },
  }),
  Trans: ({ children }: { children: React.ReactNode }) => children,
}));

const noUpdateEvents = {
  onChecking: vi.fn(),
  onAvailable: vi.fn(),
  onNotAvailable: vi.fn(),
  onDownloadProgress: vi.fn(),
  onDownloaded: vi.fn(),
  onError: vi.fn(),
};

window.electron = {
  backend: { url: null },
  app: {
    getDataDir: vi.fn().mockResolvedValue(null),
    openDataDir: vi.fn().mockResolvedValue(undefined),
  },
  update: {
    checkForUpdates: vi.fn().mockResolvedValue({ success: true }),
    downloadUpdate: vi.fn().mockResolvedValue({ success: true }),
    installUpdate: vi.fn().mockResolvedValue({ success: true }),
    getInfo: vi.fn().mockResolvedValue({ currentVersion: packageJson.version, platform: 'test' }),
    startAutoCheck: vi.fn().mockResolvedValue({ success: true }),
    stopAutoCheck: vi.fn().mockResolvedValue({ success: true }),
    ...noUpdateEvents,
  },
  notification: {
    show: vi.fn().mockResolvedValue({ success: true }),
    isSupported: vi.fn().mockResolvedValue(true),
  },
  window: {
    openChart: vi.fn().mockResolvedValue({ success: true }),
    getChartWindows: vi.fn().mockResolvedValue([]),
  },
  zoom: {
    setFactor: vi.fn(),
    getFactor: vi.fn(() => 1),
  },
};
