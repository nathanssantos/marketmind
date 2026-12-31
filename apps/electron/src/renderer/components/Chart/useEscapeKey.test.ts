import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useEscapeKey } from './useEscapeKey';

const pressEscape = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

describe('useEscapeKey', () => {
  it('calls the handler of the last render', () => {
    const first = vi.fn();
    const last = vi.fn();
    const { rerender } = renderHook(({ onEscape }) => useEscapeKey(onEscape), { initialProps: { onEscape: first } });
    rerender({ onEscape: last });

    pressEscape();

    expect(first).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledOnce();
  });

  it('stops listening when it unmounts', () => {
    const onEscape = vi.fn();
    const { unmount } = renderHook(() => useEscapeKey(onEscape));
    unmount();

    pressEscape();

    expect(onEscape).not.toHaveBeenCalled();
  });
});
