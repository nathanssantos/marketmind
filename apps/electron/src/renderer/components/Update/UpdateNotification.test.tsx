import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { downloadUpdate, installUpdate, update } = vi.hoisted(() => ({
  downloadUpdate: vi.fn().mockResolvedValue(undefined),
  installUpdate: vi.fn().mockResolvedValue(undefined),
  update: { state: {} as Record<string, unknown> },
}));

vi.mock('@renderer/hooks/useAutoUpdate', () => ({
  useAutoUpdate: () => ({
    status: 'idle',
    updateInfo: { version: '2.0.0', releaseNotes: 'Faster charts' },
    progress: null,
    error: null,
    currentVersion: '1.9.0',
    downloadUpdate,
    installUpdate,
    ...update.state,
  }),
}));

import { UpdateNotification } from './UpdateNotification';

const notification = () => (
  <ChakraProvider value={defaultSystem}>
    <UpdateNotification />
  </ChakraProvider>
);

const show = (state: Record<string, unknown>) => {
  update.state = state;
  return render(notification());
};

describe('UpdateNotification', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['idle', 'checking', 'not-available'])('shows nothing while the update is %s', (status) => {
    show({ status });
    expect(document.body.textContent).toBe('');
  });

  it('offers the download of an available update with its notes', () => {
    show({ status: 'available' });
    expect(screen.getByText('update.currentVersion')).toBeInTheDocument();
    expect(screen.getByText('Faster charts')).toBeInTheDocument();
    fireEvent.click(screen.getByText('update.downloadUpdate'));
    expect(downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('shows how much was downloaded', () => {
    show({ status: 'downloading', progress: { percent: 50, transferred: 1_572_864, total: 3_145_728, bytesPerSecond: 1_048_576 } });
    expect(screen.getByText('update.downloading')).toBeInTheDocument();
    expect(screen.getByText('1.50 MB / 3.00 MB')).toBeInTheDocument();
    expect(screen.queryByText('update.later')).toBeNull();
  });

  it('installs a downloaded update', () => {
    show({ status: 'downloaded' });
    fireEvent.click(screen.getByText('update.restartAndInstall'));
    expect(installUpdate).toHaveBeenCalledTimes(1);
  });

  it('says why the update failed and can be dismissed', () => {
    show({ status: 'error', error: { message: 'no network' } });
    expect(screen.getByText('no network')).toBeInTheDocument();
    fireEvent.click(screen.getByText('common.dismiss'));
    expect(screen.queryByText('no network')).toBeNull();
  });

  it('comes back after "later" once the update reaches another state', () => {
    const { rerender } = show({ status: 'available' });
    fireEvent.click(screen.getByText('update.later'));
    expect(screen.queryByText('update.available')).toBeNull();
    update.state = { status: 'downloaded' };
    rerender(notification());
    expect(screen.getByText('update.ready')).toBeInTheDocument();
  });
});
