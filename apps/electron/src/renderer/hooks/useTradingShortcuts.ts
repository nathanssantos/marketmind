import { useUIStore } from '@/renderer/store/uiStore';
import { useEffect, useRef, useState } from 'react';

export interface TradingShortcutsConfig {
  onLongEntry: (price: number) => void;
  onShortEntry: (price: number) => void;
  onEscape?: () => void;
  enabled: boolean;
}

export const useTradingShortcuts = ({
  enabled,
  onEscape,
}: TradingShortcutsConfig): { shiftPressed: boolean; altPressed: boolean } => {
  const [shiftPressed, setShiftPressed] = useState(false);
  const [altPressed, setAltPressed] = useState(false);
  const enableShiftAltOrderEntry = useUIStore((state) => state.enableShiftAltOrderEntry);

  const onEscapeRef = useRef(onEscape);
  const featureEnabled = enabled && enableShiftAltOrderEntry;

  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!featureEnabled) {
      setShiftPressed(false);
      setAltPressed(false);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftPressed(true);
      if (e.key === 'Alt' || e.key === 'Option') setAltPressed(true);
      if (e.key === 'Escape') {
        setShiftPressed(false);
        setAltPressed(false);
        onEscapeRef.current?.();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftPressed(false);
      if (e.key === 'Alt' || e.key === 'Option') setAltPressed(false);
    };

    const releaseKeys = () => {
      setShiftPressed(false);
      setAltPressed(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', releaseKeys);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', releaseKeys);
      releaseKeys();
    };
  }, [featureEnabled]);

  return {
    shiftPressed: featureEnabled && shiftPressed,
    altPressed: featureEnabled && altPressed,
  };
};
