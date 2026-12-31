import { Group, HStack, Stack } from '@chakra-ui/react';
import type { DialogControlProps, TradingProfile } from '@marketmind/types';
import { Button, Callout, Field, FormDialog } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { TimeframeSelector } from '../Chart/TimeframeSelector';
import { SymbolSelector } from '../SymbolSelector/SymbolSelector';
import { BulkSymbolSelector } from './BulkSymbolSelector';
import { useAddWatcherForm } from './useAddWatcherForm';
import { WatcherProfileChoice } from './WatcherProfileChoice';

interface AddWatcherDialogProps extends DialogControlProps {
  walletId: string;
  profiles: TradingProfile[];
}

export const AddWatcherDialog = ({ isOpen, onClose, walletId, profiles }: AddWatcherDialogProps): ReactElement => {
  const { t } = useTranslation();
  const { form, change, isStarting, canSubmit, submit, close } = useAddWatcherForm({ walletId, onClose });
  const { isBulkMode, symbol, bulkSymbols, interval, marketType } = form;

  const intervalField = (
    <Field label={t('tradingProfiles.watchers.interval')}>
      <TimeframeSelector selectedTimeframe={interval} onTimeframeChange={(chosen) => change({ interval: chosen })} />
    </Field>
  );

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={close}
      title={t('tradingProfiles.watchers.addTitle')}
      size="md"
      onSubmit={() => void submit()}
      submitLabel={isBulkMode
        ? t('tradingProfiles.watchers.startBulk', { count: bulkSymbols.length })
        : t('tradingProfiles.watchers.start')}
      submitColorPalette="green"
      submitDisabled={!canSubmit}
      isLoading={isStarting}
    >
      <Stack gap={3}>
        <Group attached>
          <Button size="xs" variant={isBulkMode ? 'outline' : 'solid'} onClick={() => change({ isBulkMode: false })} flex={1}>
            {t('tradingProfiles.watchers.singleMode')}
          </Button>
          <Button size="xs" variant={isBulkMode ? 'solid' : 'outline'} onClick={() => change({ isBulkMode: true })} flex={1}>
            {t('tradingProfiles.watchers.bulkMode')}
          </Button>
        </Group>

        {isBulkMode ? (
          <Stack gap={3}>
            {intervalField}
            <BulkSymbolSelector
              selectedSymbols={bulkSymbols}
              onSymbolsChange={(chosen) => change({ bulkSymbols: chosen })}
              marketType={marketType}
              onMarketTypeChange={(chosen) => change({ marketType: chosen, bulkSymbols: [] })}
            />
          </Stack>
        ) : (
          <HStack gap={3} align="flex-end">
            <Field label={t('tradingProfiles.watchers.symbol')} required>
              <SymbolSelector
                value={symbol}
                onChange={(chosen, chosenMarket) => change({ symbol: chosen, marketType: chosenMarket })}
                marketType={marketType}
                onMarketTypeChange={(chosen) => change({ marketType: chosen })}
              />
            </Field>
            {intervalField}
          </HStack>
        )}

        {marketType === 'FUTURES' && (
          <Callout tone="warning" compact>
            {t('tradingProfiles.watchers.futuresWarning')}
          </Callout>
        )}

        <WatcherProfileChoice form={form} change={change} profiles={profiles} />

        <Callout tone="info" compact>
          {t('tradingProfiles.watchers.info')}
        </Callout>
      </Stack>
    </FormDialog>
  );
};
