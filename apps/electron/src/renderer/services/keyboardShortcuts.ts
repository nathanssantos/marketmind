import { create } from 'zustand';

type ShortcutScope =
  | 'global'
  | 'chart-focus'
  | 'when-condition';

export type ShortcutGroupId = 'chart' | 'drawing' | 'trading' | 'global';

export interface ShortcutDefinition {
  id: string;
  owner?: string;
  keys: string;
  scope: ShortcutScope;
  group: ShortcutGroupId;
  description: string;
  descriptionKey?: string;
  action: (event: KeyboardEvent) => void;
  when?: () => boolean;
  preventDefault?: boolean;
  hidden?: boolean;
  allowInTypingTarget?: boolean;
}

interface KeyboardShortcutState {
  shortcuts: Record<string, ShortcutDefinition>;
  helpOpen: boolean;
  register: (def: ShortcutDefinition) => () => void;
  unregister: (key: string) => void;
  setHelpOpen: (open: boolean) => void;
}

const registryKey = ({ id, owner }: ShortcutDefinition): string => (owner ? `${id}@${owner}` : id);

export const useKeyboardShortcutStore = create<KeyboardShortcutState>((set, get) => ({
  shortcuts: {},
  helpOpen: false,
  register: (def) => {
    const key = registryKey(def);
    const existing = get().shortcuts[key];
    if (existing && existing.keys !== def.keys) {
      console.warn(`[shortcuts] id "${def.id}" re-registered with different keys (${existing.keys} → ${def.keys})`);
    }
    set((s) => ({ shortcuts: { ...s.shortcuts, [key]: def } }));
    return () => get().unregister(key);
  },
  unregister: (key) => set((s) => {
    const { [key]: _removed, ...shortcuts } = s.shortcuts;
    return { shortcuts };
  }),
  setHelpOpen: (open) => set({ helpOpen: open }),
}));

const isMac = typeof navigator !== 'undefined' && /Mac|iPad|iPhone/.test(navigator.platform);

const KEY_SYMBOLS: Partial<Record<string, string>> = {
  Mod: isMac ? '⌘' : 'Ctrl',
  Shift: '⇧',
  Alt: isMac ? '⌥' : 'Alt',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Backspace: '⌫',
  Delete: 'Del',
  ' ': 'Space',
};

const formatKey = (key: string): string => KEY_SYMBOLS[key] ?? (key.length === 1 ? key.toUpperCase() : key);

export const formatShortcutKeys = (keys: string): string => keys.split('+').map(formatKey).join(' + ');

export const matchesShortcut = (event: KeyboardEvent, keys: string): boolean => {
  const parts = keys.split('+');
  const key = parts[parts.length - 1];
  if (key === undefined) return false;

  const needsMod = parts.includes('Mod');
  const needsShift = parts.includes('Shift');
  const needsAlt = parts.includes('Alt');
  const needsCtrl = parts.includes('Ctrl');

  const modPressed = isMac ? event.metaKey : event.ctrlKey;

  if (needsMod !== modPressed) return false;
  if (needsAlt !== event.altKey) return false;
  if (needsCtrl && !event.ctrlKey) return false;

  if (key === '?') {
    return event.key === '?' || event.key === '/';
  }

  if (needsShift !== event.shiftKey) return false;

  if (key.length === 1) return event.key.toLowerCase() === key.toLowerCase();
  return event.key === key;
};

export const isTypingTarget = (target: EventTarget | null): boolean => {
  if (!target) return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; contentEditable?: string };
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable === true) return true;
  if (el.contentEditable === 'true' || el.contentEditable === 'plaintext-only') return true;
  return false;
};

export const CHART_CANVAS_DATA_ATTR = 'data-chart-keyboard-target';
