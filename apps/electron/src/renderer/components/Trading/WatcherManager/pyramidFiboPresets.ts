const DEFAULT_LEVELS = ['1', '1.272', '1.618'];

const LEVELS_OF_PRESET: Partial<Record<string, string[]>> = {
  '1.618': ['1.618'],
  conservative: ['1', '1.618'],
  default: DEFAULT_LEVELS,
  moderate: ['1.272', '1.618', '2'],
  all: ['1', '1.272', '1.618', '2', '2.618'],
};

const DEEPEST_PRESET_LEVELS = 5;

const parseLevels = (stored: string): unknown[] | null => {
  try {
    const levels: unknown = JSON.parse(stored);
    return Array.isArray(levels) ? levels : null;
  } catch {
    return null;
  }
};

export const fiboPresetOf = (stored: string | null | undefined): string => {
  const levels = typeof stored === 'string' ? parseLevels(stored) : DEFAULT_LEVELS;
  if (!levels) return 'conservative';
  if (levels.length === DEEPEST_PRESET_LEVELS) return 'all';
  const match = Object.entries(LEVELS_OF_PRESET).find(([, preset = []]) =>
    preset.length === levels.length && preset.every((level) => levels.includes(level)));
  return match?.[0] ?? 'custom';
};

export const storedLevelsOfPreset = (preset: string): string | null => {
  const levels = LEVELS_OF_PRESET[preset];
  return levels ? JSON.stringify(levels) : null;
};
