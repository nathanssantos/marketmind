import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useUIStore } from '@renderer/store/uiStore';
import { useEntryModifierKeys } from './useEntryModifierKeys';

const send = (type: 'keydown' | 'keyup', key: string): void => {
  act(() => {
    window.dispatchEvent(new KeyboardEvent(type, { key }));
  });
};

describe('useEntryModifierKeys', () => {
  const enabledBefore = useUIStore.getState().enableShiftAltOrderEntry;

  beforeEach(() => useUIStore.setState({ enableShiftAltOrderEntry: true }));
  afterEach(() => useUIStore.setState({ enableShiftAltOrderEntry: enabledBefore }));

  describe.each([
    ['Shift', 'shiftPressed'],
    ['Alt', 'altPressed'],
  ] as const)('%s', (key, field) => {
    it('is pressed until it goes up', () => {
      const { result } = renderHook(useEntryModifierKeys);
      send('keydown', key);
      expect(result.current[field]).toBe(true);
      send('keyup', key);
      expect(result.current[field]).toBe(false);
    });

    it('is released when the window loses focus before it goes up', () => {
      const { result } = renderHook(useEntryModifierKeys);
      send('keydown', key);
      act(() => {
        window.dispatchEvent(new Event('blur'));
      });
      expect(result.current[field]).toBe(false);
    });

    it('is released by Escape', () => {
      const { result } = renderHook(useEntryModifierKeys);
      send('keydown', key);
      send('keydown', 'Escape');
      expect(result.current[field]).toBe(false);
    });

    it('is ignored when entering orders with the keys is off', () => {
      useUIStore.setState({ enableShiftAltOrderEntry: false });
      const { result } = renderHook(useEntryModifierKeys);
      send('keydown', key);
      expect(result.current[field]).toBe(false);
    });
  });
});
