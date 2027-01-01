const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

export interface DurationUnits {
  minutes: (minutes: number) => string;
  hours: (hours: number | string) => string;
}

const SHORT_UNITS: DurationUnits = {
  minutes: (minutes) => `${minutes}m`,
  hours: (hours) => `${hours}h`,
};

export const formatTradeDuration = (hours: number, units: DurationUnits = SHORT_UNITS): string => {
  if (hours <= 0) return '–';
  if (hours < 1) return units.minutes(Math.round(hours * MINUTES_PER_HOUR));
  if (hours < HOURS_PER_DAY) return units.hours(hours.toFixed(1));

  const days = Math.floor(hours / HOURS_PER_DAY);
  const remainingHours = Math.round(hours - days * HOURS_PER_DAY);
  return remainingHours > 0 ? `${days}d ${units.hours(remainingHours)}` : `${days}d`;
};
