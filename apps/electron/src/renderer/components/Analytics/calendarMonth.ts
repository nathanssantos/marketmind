import type { RouterOutputs } from '../../services/trpc';

export type DailyPerformance = RouterOutputs['analytics']['getDailyPerformance'][number];
export type CalendarDay = number | null;

export interface CalendarMonth {
  year: number;
  month: number;
}

export interface PeriodSummary {
  pnl: number;
  pnlPercent: number;
  tradesClosed: number;
  winRate: number;
  profitFactor: number | null;
  hasTrades: boolean;
}

const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;

export const currentMonth = (): CalendarMonth => {
  const now = new Date();
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
};

export const previousMonth = ({ year, month }: CalendarMonth): CalendarMonth =>
  (month === 1 ? { year: year - 1, month: MONTHS_PER_YEAR } : { year, month: month - 1 });

export const nextMonth = ({ year, month }: CalendarMonth): CalendarMonth =>
  (month === MONTHS_PER_YEAR ? { year: year + 1, month: 1 } : { year, month: month + 1 });

export const isSameMonth = (a: CalendarMonth, b: CalendarMonth): boolean => a.year === b.year && a.month === b.month;

export const dateKeyOf = ({ year, month }: CalendarMonth, day: number): string =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

export const weeksOf = ({ year, month }: CalendarMonth): CalendarDay[][] => {
  const daysBefore = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weekCount = Math.ceil((daysBefore + daysInMonth) / DAYS_PER_WEEK);

  return Array.from({ length: weekCount }, (_week, weekIndex) =>
    Array.from({ length: DAYS_PER_WEEK }, (_day, dayIndex) => {
      const day = weekIndex * DAYS_PER_WEEK + dayIndex - daysBefore + 1;
      return day >= 1 && day <= daysInMonth ? day : null;
    }));
};

const profitFactorOf = (grossProfit: number, grossLoss: number): number | null => {
  if (grossLoss > 0) return grossProfit / grossLoss;
  return grossProfit > 0 ? null : 0;
};

export const summarizeDays = (days: DailyPerformance[]): PeriodSummary => {
  const total = (field: 'pnl' | 'wins' | 'losses' | 'grossProfit' | 'grossLoss'): number =>
    days.reduce((sum, day) => sum + day[field], 0);
  const pnl = total('pnl');
  const wins = total('wins');
  const tradesClosed = wins + total('losses');
  const balanceAtStart = days[0]?.balanceAtStart ?? 0;

  return {
    pnl,
    pnlPercent: balanceAtStart > 0 ? (pnl / balanceAtStart) * 100 : 0,
    tradesClosed,
    winRate: tradesClosed > 0 ? (wins / tradesClosed) * 100 : 0,
    profitFactor: profitFactorOf(total('grossProfit'), total('grossLoss')),
    hasTrades: days.length > 0,
  };
};
