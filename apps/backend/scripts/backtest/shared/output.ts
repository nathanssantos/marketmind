import { writeSync } from 'fs';

const STDOUT = 1;
const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;
const LOG_BANNER_WIDTH = 80;

export const log = (...args: unknown[]): void => {
  writeSync(STDOUT, `${args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ')}\n`);
};

export const messageOf = (error: unknown): unknown => (error instanceof Error ? error.message : error);

export const fmt = (value: number, decimals = 2): string => value.toFixed(decimals);
export const signed = (value: number): string => `${value >= 0 ? '+' : ''}${fmt(value)}`;
export const pct = (value: number): string => `${signed(value)}%`;

const splitDuration = (ms: number): { hours: number; minutes: number } => ({
  hours: Math.floor(ms / MS_PER_HOUR),
  minutes: Math.floor((ms % MS_PER_HOUR) / MS_PER_MINUTE),
});

export const formatElapsed = (ms: number): string => {
  const { hours, minutes } = splitDuration(ms);
  return `${hours}h ${minutes}m`;
};

export const formatEta = (ms: number): string => {
  if (ms <= 0) return '0m';
  const { hours, minutes } = splitDuration(ms);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
};

export const logTitle = (title: string, width = LOG_BANNER_WIDTH): void => {
  log('='.repeat(width));
  log(title);
  log('='.repeat(width));
};

export const logSection = (title: string, width = LOG_BANNER_WIDTH): void => {
  log('');
  logTitle(title, width);
};
