import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutTab } from './AboutTab';

const mocks = vi.hoisted(() => ({
  prefs: {} as Record<string, unknown>,
  setPref: vi.fn(),
  update: {
    status: 'idle',
    updateInfo: null as { version: string } | null,
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    startAutoCheck: vi.fn(),
    stopAutoCheck: vi.fn(),
  },
}));

vi.mock('@renderer/store/preferencesStore', () => ({
  useUIPref: (key: string, defaultValue: unknown) => [
    mocks.prefs[key] ?? defaultValue,
    (value: unknown) => { mocks.setPref(key, value); },
  ],
}));

vi.mock('@renderer/hooks/useAutoUpdate', () => ({ useAutoUpdate: () => mocks.update }));

vi.mock('@renderer/hooks/useDebounceCallback', () => ({ useDebounceCallback: (fn: () => void) => fn }));

vi.mock('@renderer/constants/defaults', () => ({
  DEFAULT_AUTO_UPDATE_SETTINGS: { autoCheckUpdates: true, autoDownloadUpdates: true, updateCheckInterval: 24 },
}));

const renderTab = () => {
  render(<ChakraProvider value={defaultSystem}><AboutTab /></ChakraProvider>);
};

const flip = (testId: string) => {
  const input = screen.getByTestId(testId).querySelector('input');
  if (!input) throw new Error(`${testId} has no input`);
  fireEvent.click(input);
};

describe('AboutTab automatic updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prefs = { autoCheckUpdates: true, autoDownloadUpdates: false, updateCheckInterval: 12 };
    mocks.update.status = 'idle';
    mocks.update.updateInfo = null;
  });

  it('stops the periodic check when it is switched off', async () => {
    renderTab();

    flip('updates-auto-check');

    await waitFor(() => { expect(mocks.setPref.mock.calls).toEqual([['autoCheckUpdates', false]]); });
    expect(mocks.update.stopAutoCheck).toHaveBeenCalledOnce();
    expect(mocks.update.startAutoCheck).not.toHaveBeenCalled();
  });

  it('starts the periodic check with the saved interval when it is switched on, and only then shows the interval', async () => {
    mocks.prefs['autoCheckUpdates'] = false;
    renderTab();
    expect(screen.queryByRole('slider', { hidden: true })).toBeNull();

    flip('updates-auto-check');

    await waitFor(() => { expect(mocks.update.startAutoCheck.mock.calls).toEqual([[12]]); });
    expect(mocks.setPref.mock.calls).toEqual([['autoCheckUpdates', true]]);
  });

  it('saves a new interval and restarts the periodic check with it', async () => {
    renderTab();

    screen.getByRole('slider', { hidden: true }).focus();
    await userEvent.keyboard('{ArrowRight}');

    await waitFor(() => { expect(mocks.setPref.mock.calls).toEqual([['updateCheckInterval', 13]]); });
    expect(mocks.update.stopAutoCheck).toHaveBeenCalledOnce();
    expect(mocks.update.startAutoCheck.mock.calls).toEqual([[13]]);
  });

  it('goes back to the defaults', () => {
    renderTab();

    fireEvent.click(screen.getByText('settings.resetToDefaults'));

    expect(mocks.setPref.mock.calls).toEqual([
      ['autoCheckUpdates', true],
      ['autoDownloadUpdates', true],
      ['updateCheckInterval', 24],
    ]);
    expect(mocks.update.startAutoCheck.mock.calls).toEqual([[24]]);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('with automatic download %s, an available update is downloaded %i times', (isAutoDownloadOn, downloads) => {
    mocks.prefs['autoDownloadUpdates'] = isAutoDownloadOn;
    mocks.update.status = 'available';
    mocks.update.updateInfo = { version: '9.9.9' };

    renderTab();

    expect(mocks.update.downloadUpdate).toHaveBeenCalledTimes(downloads);
    expect(screen.getByText('about.update.available')).toBeDefined();
  });

  it.each([
    ['not-available', 'about.update.upToDate'],
    ['downloaded', 'about.update.readyToInstall'],
    ['checking', 'settings.autoUpdate.checking'],
  ])('tells that the update is %s', (status, text) => {
    mocks.update.status = status;

    renderTab();

    expect(screen.getByText(text)).toBeDefined();
  });

  it('checks for updates on demand', () => {
    renderTab();

    fireEvent.click(screen.getByTestId('updates-check-now'));

    expect(mocks.update.checkForUpdates).toHaveBeenCalledOnce();
  });
});
