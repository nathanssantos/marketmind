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

type CooldownLength = Pick<Cooldown, 'interval' | 'cooldownMinutes'>;

const candlesIn = ({ interval, cooldownMinutes }: CooldownLength): number =>
  ((cooldownMinutes ?? TRADING_DEFAULTS.COOLDOWN_MINUTES) * TIME_MS.MINUTE) / INTERVAL_MS[interval];

export const cooldownCandles = (length: CooldownLength): number => Math.floor(candlesIn(length));

const closeAfter = ({ startedAt, interval }: Cooldown, candles: number): number => {
  const firstClose = getNextOpenTime(alignToIntervalStart(startedAt, interval), interval);
  return Array.from({ length: candles }).reduce<number>((closeTime) => getNextOpenTime(closeTime, interval), firstClose);
};

export const cooldownEndsAt = (cooldown: Cooldown): number => closeAfter(cooldown, cooldownCandles(cooldown));

export const entryRetryCooldownEndsAt = (cooldown: Cooldown): number => closeAfter(cooldown, Math.ceil(candlesIn(cooldown)));

export const isCoolingDown = ({ now, ...cooldown }: Cooldown & { now: number }): boolean =>
  now > cooldown.startedAt && now < cooldownEndsAt(cooldown);
