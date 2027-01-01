const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;

const twoDigits = (value: number): string => value.toString().padStart(2, '0');

export const formatCountdown = (seconds: number): string => {
  if (seconds <= 0) return '00:00';

  const days = Math.floor(seconds / SECONDS_PER_DAY);
  const hours = Math.floor((seconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  const minutes = twoDigits(Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE));
  const remainder = twoDigits(seconds % SECONDS_PER_MINUTE);

  if (days > 0) return `${days}d ${twoDigits(hours)}:${minutes}`;
  if (hours > 0) return `${hours}h ${minutes}:${remainder}`;
  return `${minutes}:${remainder}`;
};

export const secondsUntil = (timestamp: number): number =>
  Math.max(0, Math.floor((timestamp - Date.now()) / 1000));
