import { useEffect } from 'react';
import {
  CHART_CANVAS_DATA_ATTR,
  isTypingTarget,
  matchesShortcut,
  useKeyboardShortcutStore,
} from '@renderer/services/keyboardShortcuts';

type Shortcut = ReturnType<typeof useKeyboardShortcutStore.getState>['shortcuts'][string];

const isChartFocused = (): boolean =>
  document.activeElement instanceof HTMLElement && document.activeElement.hasAttribute(CHART_CANVAS_DATA_ATTR);

const isAvailable = (shortcut: Shortcut, target: EventTarget | null): boolean => {
  if (isTypingTarget(target) && !shortcut.allowInTypingTarget) return false;
  if (shortcut.scope === 'chart-focus' && !isChartFocused()) return false;
  return shortcut.when?.() ?? true;
};

export const KeyboardShortcutDispatcher = (): null => {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const { shortcuts, helpOpen, setHelpOpen } = useKeyboardShortcutStore.getState();

      if (event.key === 'Escape' && helpOpen) {
        event.preventDefault();
        setHelpOpen(false);
        return;
      }

      for (const shortcut of Object.values(shortcuts)) {
        if (!matchesShortcut(event, shortcut.keys) || !isAvailable(shortcut, event.target)) continue;

        if (shortcut.preventDefault !== false) event.preventDefault();
        shortcut.action(event);
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return null;
};
