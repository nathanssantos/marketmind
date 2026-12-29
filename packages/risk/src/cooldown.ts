import {
  INTERVAL_MS,
  TIME_MS,
  TRADING_DEFAULTS,
  alignToIntervalStart,
  getNextOpenTime,
  type TimeInterval,
} from '@marketmind/types';

export interface Cooldown {
  startedAt: number;
  interval: TimeInterval;
  cooldownMinutes?: number | null;
}

export const cooldownCandles = ({ interval, cooldownMinutes }: Pick<Cooldown, 'interval' | 'cooldownMinutes'>): number =>
  Math.ceil(((cooldownMinutes ?? TRADING_DEFAULTS.COOLDOWN_MINUTES) * TIME_MS.MINUTE) / INTERVAL_MS[interval]);

export const cooldownEndsAt = ({ startedAt, interval, cooldownMinutes }: Cooldown): number => {
  const firstClose = getNextOpenTime(alignToIntervalStart(startedAt, interval), interval);
  return Array.from({ length: cooldownCandles({ interval, cooldownMinutes }) })
    .reduce<number>((closeTime) => getNextOpenTime(closeTime, interval), firstClose);
};

export const isCoolingDown = ({ now, ...cooldown }: Cooldown & { now: number }): boolean =>
  now >= cooldown.startedAt && now < cooldownEndsAt(cooldown);
