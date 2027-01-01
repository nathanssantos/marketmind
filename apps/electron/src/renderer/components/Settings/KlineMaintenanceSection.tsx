import { Badge, Button, Callout, FormRow, FormSection, Switch } from '@renderer/components/ui';
import {
  TradingTable, TradingTableCell, TradingTableRow, type TradingTableColumn,
} from '@renderer/components/Trading/TradingTable';
import type { RouterOutputs } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import { Box } from '@chakra-ui/react';
import { TIME_MS } from '@marketmind/types';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuWrench } from 'react-icons/lu';

const HOURS_PER_DAY = 24;

type MaintenanceStatus = RouterOutputs['kline']['getMaintenanceStatus'];
type RepairResult = RouterOutputs['kline']['repairAll'];

const formatTimeAgo = (date: Date | string | null): string => {
  if (!date) return '—';
  const elapsedMs = Date.now() - new Date(date).getTime();
  const hours = Math.floor(elapsedMs / TIME_MS.HOUR);
  if (hours < 1) return `${Math.floor(elapsedMs / TIME_MS.MINUTE)}m ago`;
  if (hours < HOURS_PER_DAY) return `${hours}h ago`;
  return `${Math.floor(hours / HOURS_PER_DAY)}d ago`;
};

const statusColumns = (t: (key: string) => string): TradingTableColumn[] => [
  { key: 'symbol', header: t('settings.data.status.symbol'), sticky: true, minW: '100px' },
  { key: 'interval', header: t('settings.data.status.interval'), minW: '70px' },
  { key: 'market', header: t('settings.data.status.market'), minW: '90px' },
  { key: 'lastCheck', header: t('settings.data.status.lastCheck'), minW: '100px' },
  { key: 'gaps', header: t('settings.data.status.gapsFound'), textAlign: 'right', minW: '70px' },
  { key: 'corrupted', header: t('settings.data.status.corruptedFixed'), textAlign: 'right', minW: '90px' },
];

const MaintenanceStatusTable = ({ entries }: { entries: MaintenanceStatus }): ReactElement => {
  const { t } = useTranslation();

  return (
    <FormSection title={t('settings.data.status.title')}>
      <TradingTable columns={statusColumns(t)} minW="600px">
        {entries.map((entry) => (
          <TradingTableRow key={`${entry.symbol}-${entry.interval}-${entry.marketType}`}>
            <TradingTableCell sticky>{entry.symbol}</TradingTableCell>
            <TradingTableCell>{entry.interval}</TradingTableCell>
            <TradingTableCell>
              <Badge size="sm" px={2} colorPalette={entry.marketType === 'FUTURES' ? 'orange' : 'blue'}>
                {entry.marketType}
              </Badge>
            </TradingTableCell>
            <TradingTableCell>{formatTimeAgo(entry.lastGapCheck)}</TradingTableCell>
            <TradingTableCell textAlign="right">
              <Badge size="sm" px={2} colorPalette={entry.gapsFound > 0 ? 'red' : 'green'}>{entry.gapsFound}</Badge>
            </TradingTableCell>
            <TradingTableCell textAlign="right">
              <Badge size="sm" px={2} colorPalette={entry.corruptedFixed > 0 ? 'orange' : 'green'}>{entry.corruptedFixed}</Badge>
            </TradingTableCell>
          </TradingTableRow>
        ))}
      </TradingTable>
    </FormSection>
  );
};

const RepairSummary = ({ pairsChecked, gapsFilled, corruptedFixed }: RepairResult): ReactElement => {
  const { t } = useTranslation();

  return (
    <Callout tone={gapsFilled > 0 || corruptedFixed > 0 ? 'warning' : 'success'} compact>
      {t('settings.data.maintenance.pairsChecked', { count: pairsChecked })}
      {' · '}
      {t('settings.data.maintenance.gapsFilled', { count: gapsFilled })}
      {' · '}
      {t('settings.data.maintenance.corruptedFixed', { count: corruptedFixed })}
    </Callout>
  );
};

export const KlineMaintenanceSection = (): ReactElement => {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const { data: statusEntries, refetch: refetchStatus } = trpc.kline.getMaintenanceStatus.useQuery();
  const { data: periodic, refetch: refetchPeriodic } = trpc.kline.isPeriodicEnabled.useQuery();
  const [repairResult, setRepairResult] = useState<RepairResult | null>(null);

  const setPeriodicMutation = trpc.kline.setPeriodicEnabled.useMutation({
    onSuccess: () => { void refetchPeriodic(); },
  });

  const repairAllMutation = trpc.kline.repairAll.useMutation({
    onSuccess: (result) => {
      setRepairResult(result);
      void refetchStatus();
      void utils.kline.list.invalidate();
    },
  });

  return (
    <>
      <FormSection
        title={t('settings.data.maintenance.title')}
        description={t('settings.data.maintenance.description')}
      >
        <FormRow
          label={t('settings.data.maintenance.periodicEnabled')}
          helper={t('settings.data.maintenance.periodicEnabledHelper')}
        >
          <Switch
            checked={periodic?.enabled ?? false}
            onCheckedChange={(enabled) => setPeriodicMutation.mutate({ enabled })}
            size="sm"
            aria-label={t('settings.data.maintenance.periodicEnabled')}
            data-testid="data-maintenance-periodic"
          />
        </FormRow>
        <Box>
          <Button
            variant="outline"
            size="sm"
            onClick={() => { setRepairResult(null); repairAllMutation.mutate(); }}
            loading={repairAllMutation.isPending}
            loadingText={t('settings.data.maintenance.repairing')}
            data-testid="data-repair-all"
          >
            <LuWrench />
            {t('settings.data.maintenance.repairAll')}
          </Button>
        </Box>

        {repairResult && <RepairSummary {...repairResult} />}
      </FormSection>

      {statusEntries && statusEntries.length > 0 && <MaintenanceStatusTable entries={statusEntries} />}
    </>
  );
};
