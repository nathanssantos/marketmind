import { useUIStore } from '@renderer/store/uiStore';
import { useEffect, useState } from 'react';

export interface EntryModifierKeys {
  shiftPressed: boolean;
  altPressed: boolean;
}

const RELEASED: EntryModifierKeys = { shiftPressed: false, altPressed: false };

const FIELD_BY_KEY: Readonly<Record<string, keyof EntryModifierKeys>> = {
  Shift: 'shiftPressed',
  Alt: 'altPressed',
  Option: 'altPressed',
};

export const useEntryModifierKeys = (): EntryModifierKeys => {
  const isEnabled = useUIStore((state) => state.enableShiftAltOrderEntry);
  const [pressedKeys, setPressedKeys] = useState(RELEASED);

  useEffect(() => {
    if (!isEnabled) return;

    const release = (): void => setPressedKeys(RELEASED);
    const setPressed = (key: string, isPressed: boolean): void => {
      const field = FIELD_BY_KEY[key];
      if (field) setPressedKeys((current) => (current[field] === isPressed ? current : { ...current, [field]: isPressed }));
    };
    const handleKeyDown = ({ key }: KeyboardEvent): void => (key === 'Escape' ? release() : setPressed(key, true));
    const handleKeyUp = ({ key }: KeyboardEvent): void => setPressed(key, false);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', release);
      release();
    };
  }, [isEnabled]);

  return pressedKeys;
};
