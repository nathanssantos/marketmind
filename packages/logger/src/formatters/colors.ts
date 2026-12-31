const ESCAPE = '\x1b';

const COLORS = {
  reset: `${ESCAPE}[0m`,
  bright: `${ESCAPE}[1m`,
  dim: `${ESCAPE}[2m`,
  green: `${ESCAPE}[32m`,
  yellow: `${ESCAPE}[33m`,
  red: `${ESCAPE}[31m`,
  cyan: `${ESCAPE}[36m`,
  magenta: `${ESCAPE}[35m`,
  blue: `${ESCAPE}[34m`,
  gray: `${ESCAPE}[90m`,
  white: `${ESCAPE}[37m`,
} as const;

export type ColorName = keyof typeof COLORS;

export const colorize = (text: string, color: ColorName): string =>
  `${COLORS[color]}${text}${COLORS.reset}`;

export const stripAnsi = (str: string): string =>
  str.replace(new RegExp(`${ESCAPE}\\[[0-9;]*m`, 'g'), '');
