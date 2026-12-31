import { Box, Flex, Grid, GridItem, Stack, Text } from '@chakra-ui/react';
import { Button, LoadingSpinner, PanelHeader } from '@renderer/components/ui';
import { DEFAULT_CURRENCY } from '@marketmind/types';
import { MM } from '@marketmind/tokens';
import { QUERY_CONFIG } from '@shared/constants';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { convertUsdtToBrl, useCurrencyStore } from '../../store/currencyStore';
import { formatBRL, formatRatio, formatSignedPercent, formatWalletCurrencyWithSign } from '../../utils/currencyFormatter';
import { pnlColor } from '../../utils/pnlColor';
import { trpc } from '../../utils/trpc';
import {
  currentMonth,
  dateKeyOf,
  isSameMonth,
  nextMonth,
  previousMonth,
  summarizeDays,
  weeksOf,
  type CalendarDay,
  type DailyPerformance,
  type PeriodSummary,
} from './calendarMonth';

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const WEEK_GRID = 'repeat(8, 1fr)';
const MONTH_ABBREVIATION_LENGTH = 3;

const pnlBackground = (pnl: number): string => {
  if (pnl > 0) return 'trading.profit/20';
  return pnl < 0 ? 'trading.loss/20' : 'bg.muted';
};

const ColumnTitle = ({ label }: { label: string }): ReactElement => (
  <GridItem>
    <Text fontSize="xs" color="fg.muted" textAlign="center" fontWeight="medium">
      {label}
    </Text>
  </GridItem>
);

interface PnlCellProps {
  heading: string | number;
  pnl: number;
  pnlPercent: number;
  currency: string;
  tooltip?: string;
  ratios?: Pick<PeriodSummary, 'winRate' | 'profitFactor'>;
}

const PnlCell = ({ heading, pnl, pnlPercent, currency, tooltip, ratios }: PnlCellProps): ReactElement => {
  const usdtBrlRate = useCurrencyStore((s) => s.usdtBrlRate);
  const showBrlValues = useCurrencyStore((s) => s.showBrlValues);
  const color = pnlColor(pnl);

  return (
    <Box bg={pnlBackground(pnl)} borderRadius="sm" p={1} h="100%" title={tooltip}>
      <Text fontSize="10px" color="fg.muted" lineHeight="1" mb="2px">{heading}</Text>
      <Text fontSize="10px" fontWeight="bold" color={color} lineHeight="1.2">
        {formatWalletCurrencyWithSign(pnl, currency)}
      </Text>
      <Text fontSize="9px" color={color} lineHeight="1.2">{formatSignedPercent(pnlPercent)}</Text>
      {showBrlValues && (
        <Text fontSize="9px" color="fg.muted" lineHeight="1.2">
          {pnl < 0 ? '-' : ''}{formatBRL(convertUsdtToBrl(Math.abs(pnl), usdtBrlRate))}
        </Text>
      )}
      {ratios && (
        <Text fontSize="9px" color="fg.muted" lineHeight="1.2">
          WR {ratios.winRate.toFixed(0)}% · PF {formatRatio(ratios.profitFactor, 1)}
        </Text>
      )}
    </Box>
  );
};

interface SummaryCellProps {
  heading: string;
  summary: PeriodSummary;
  currency: string;
}

const SummaryCell = ({ heading, summary, currency }: SummaryCellProps): ReactElement => (
  <PnlCell
    heading={heading}
    pnl={summary.pnl}
    pnlPercent={summary.pnlPercent}
    currency={currency}
    ratios={summary.tradesClosed > 0 ? summary : undefined}
  />
);

interface DayCellProps {
  day: CalendarDay;
  performance: DailyPerformance | undefined;
  currency: string;
}

const DayCell = ({ day, performance, currency }: DayCellProps): ReactElement => {
  const { t } = useTranslation();
  if (day === null) return <Box h="100%" />;

  if (!performance) {
    return (
      <Box bg="bg.muted" borderRadius="sm" p={1} h="100%" opacity={0.5}>
        <Text fontSize="10px" color="fg.muted" lineHeight="1">{day}</Text>
      </Box>
    );
  }

  return (
    <PnlCell
      heading={day}
      pnl={performance.pnl}
      pnlPercent={performance.pnlPercent}
      currency={currency}
      tooltip={t('trading.analytics.calendar.trades', { count: performance.tradesCount })}
    />
  );
};

interface WeekRowProps {
  weekNumber: number;
  days: { day: CalendarDay; performance: DailyPerformance | undefined }[];
  currency: string;
}

const WeekRow = ({ weekNumber, days, currency }: WeekRowProps): ReactElement => {
  const summary = summarizeDays(days.flatMap(({ performance }) => performance ?? []));

  return (
    <Grid templateColumns={WEEK_GRID} gap={1} mb={1}>
      {days.map(({ day, performance }, weekday) => (
        <GridItem key={WEEKDAY_KEYS[weekday]}>
          <DayCell day={day} performance={performance} currency={currency} />
        </GridItem>
      ))}
      <GridItem>
        {summary.hasTrades ? (
          <SummaryCell heading={`W${weekNumber}`} summary={summary} currency={currency} />
        ) : (
          <Box bg="bg.muted" borderRadius="sm" p={1} h="100%" opacity={0.5} />
        )}
      </GridItem>
    </Grid>
  );
};

interface PerformanceCalendarProps {
  walletId: string;
  currency?: string;
}

export const PerformanceCalendar = ({ walletId, currency = DEFAULT_CURRENCY }: PerformanceCalendarProps): ReactElement => {
  const { t } = useTranslation();
  const [shown, setShown] = useState(currentMonth);
  const isLatestMonth = isSameMonth(shown, currentMonth());

  const { data, isLoading } = trpc.analytics.getDailyPerformance.useQuery(
    { walletId, year: shown.year, month: shown.month, tz: 'UTC' },
    { enabled: !!walletId, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM }
  );

  const days = data ?? [];
  const performanceByDate = new Map(days.map((performance) => [performance.date, performance]));
  const monthName = t(`trading.analytics.calendar.months.${shown.month}`);

  const showNextMonth = (): void => {
    if (!isLatestMonth) setShown(nextMonth);
  };

  return (
    <Stack gap={3}>
      <PanelHeader
        title={t('trading.analytics.calendar.title')}
        action={
          <Flex align="center" gap={1.5}>
            <Button size={MM.buttonSize.nav} variant="outline" onClick={() => setShown(previousMonth)} px={1.5} minW="auto">
              ‹
            </Button>
            <Text fontSize="xs" fontWeight="medium" minW="100px" textAlign="center">
              {monthName} {shown.year}
            </Text>
            <Button size={MM.buttonSize.nav} variant="outline" onClick={showNextMonth} px={1.5} minW="auto" disabled={isLatestMonth}>
              ›
            </Button>
          </Flex>
        }
      />

      {isLoading ? (
        <LoadingSpinner />
      ) : (
        <Box>
          <Grid templateColumns={WEEK_GRID} gap={1} mb={1}>
            {WEEKDAY_KEYS.map((key) => (
              <ColumnTitle key={key} label={t(`trading.analytics.calendar.weekdays.${key}`)} />
            ))}
            <ColumnTitle label={t('trading.analytics.calendar.week')} />
          </Grid>

          {weeksOf(shown).map((week, weekIndex) => (
            <WeekRow
              key={dateKeyOf(shown, weekIndex)}
              weekNumber={weekIndex + 1}
              days={week.map((day) => ({
                day,
                performance: day === null ? undefined : performanceByDate.get(dateKeyOf(shown, day)),
              }))}
              currency={currency}
            />
          ))}

          {days.length > 0 ? (
            <Grid templateColumns={WEEK_GRID} gap={1} mt={1}>
              <GridItem colSpan={7} />
              <GridItem>
                <SummaryCell
                  heading={monthName.slice(0, MONTH_ABBREVIATION_LENGTH)}
                  summary={summarizeDays(days)}
                  currency={currency}
                />
              </GridItem>
            </Grid>
          ) : (
            <Text fontSize="sm" color="fg.muted" textAlign="center" py={4}>
              {t('trading.analytics.calendar.noData')}
            </Text>
          )}
        </Box>
      )}
    </Stack>
  );
};
