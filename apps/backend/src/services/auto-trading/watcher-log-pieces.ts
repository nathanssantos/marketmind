import { colorize, type ColorName } from '@marketmind/logger';

export const ICONS = {
  SUCCESS: '✓',
  ERROR: '✗',
  WARNING: '!',
  PENDING: '~',
  SKIP: '~',
  ACTION: '>',
  INFO: '·',
} as const;

export const DIRECTION = {
  LONG: 'LONG',
  SHORT: 'SHORT',
} as const;

const fmtTime = (date: Date): string =>
  date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export const header = (title: string, time: Date, durationMs: number): string =>
  colorize(`--- ${title.toLowerCase()}`, 'cyan') + colorize(` · ${fmtTime(time)} · ${durationMs}ms ---`, 'dim');

export const dimHeader = (title: string, time: Date, durationMs: number): string =>
  colorize(`--- ${title.toLowerCase()}`, 'dim') + colorize(` · ${fmtTime(time)} · ${durationMs}ms ---`, 'dim');

export const joinParts = (parts: string[]): string => parts.filter(Boolean).join(colorize(' · ', 'dim'));

export const dirDisplay = (direction: string): string => {
  const icon = direction === DIRECTION.LONG ? '▲' : '▼';
  const color: ColorName = direction === DIRECTION.LONG ? 'green' : 'red';
  return colorize(`${icon}${direction}`, color);
};

export const whenAny = (count: number, text: string, color: ColorName): string => (count > 0 ? colorize(text, color) : '');

export const section = (title: string, color: ColorName, rows: string[]): string[] =>
  rows.length > 0 ? ['', colorize(title, color), ...rows] : [];
