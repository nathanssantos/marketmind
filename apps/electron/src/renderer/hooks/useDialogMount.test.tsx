import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { renderHook, type RenderHookResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDialogMount } from './useDialogMount';

const DIALOG = 'TestDialog';

const renderDialog = (open: boolean): RenderHookResult<void, { open: boolean }> =>
  renderHook((props: { open: boolean }) => useDialogMount(DIALOG, props.open), { initialProps: { open } });

describe('useDialogMount', () => {
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    vi.spyOn(perfMonitor, 'markDialogOpening').mockImplementation((name) => { calls.push(`opening ${name}`); });
    vi.spyOn(perfMonitor, 'recordDialogOpened').mockImplementation((name) => { calls.push(`opened ${name}`); });
    vi.spyOn(perfMonitor, 'forgetDialogOpening').mockImplementation((name) => { calls.push(`forgotten ${name}`); });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marks the opening before the dialog is on screen and records it after', () => {
    const { rerender } = renderDialog(false);
    rerender({ open: true });
    expect(calls).toEqual([`opening ${DIALOG}`, `opened ${DIALOG}`]);
  });

  it('starts over when the dialog closes and opens again', () => {
    const { rerender } = renderDialog(true);
    calls.length = 0;
    rerender({ open: false });
    rerender({ open: true });
    expect(calls).toEqual([`forgotten ${DIALOG}`, `opening ${DIALOG}`, `opened ${DIALOG}`]);
  });

  it('records nothing for a dialog that never opens', () => {
    renderDialog(false);
    expect(calls).toEqual([]);
  });
});
