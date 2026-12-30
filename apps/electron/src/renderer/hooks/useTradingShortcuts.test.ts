import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUIStore } from '@/renderer/store/uiStore';
import { useTradingShortcuts } from './useTradingShortcuts';

const press = (key: string): void => {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
};

describe('useTradingShortcuts', () => {
  const enabledBefore = useUIStore.getState().enableShiftAltOrderEntry;

  beforeEach(() => useUIStore.setState({ enableShiftAltOrderEntry: true }));
  afterEach(() => useUIStore.setState({ enableShiftAltOrderEntry: enabledBefore }));

  it.each([
    ['Shift', 'shiftPressed'],
    ['Alt', 'altPressed'],
  ] as const)('releases %s when the window loses focus before the key goes up', (key, field) => {
    const { result } = renderHook(() =>
      useTradingShortcuts({ onLongEntry: vi.fn(), onShortEntry: vi.fn(), enabled: true }),
    );
    press(key);
    expect(result.current[field]).toBe(true);

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    expect(result.current[field]).toBe(false);
  });
});
