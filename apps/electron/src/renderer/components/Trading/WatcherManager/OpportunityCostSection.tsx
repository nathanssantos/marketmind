import { Flex, HStack, Stack, Text } from '@chakra-ui/react';
import type { WalletType } from '@marketmind/types';
import { Badge, Field, FormRow, FormSection, Select, Switch } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { BoundedNumberInput } from './BoundedNumberInput';
import { FilterToggle } from './FilterToggle';
import type { WatcherConfig } from './types';

const TEXT = 'settings.algorithmicAutoTrading.opportunityCost';
const DEFAULT_MAX_HOLDING_BARS = 20;
const DEFAULT_TIGHTEN_AFTER_BARS = 10;

export interface OpportunityCostSectionProps {
  config: WatcherConfig | undefined;
  walletId: string;
  walletType: WalletType | null | undefined;
  onConfigUpdate: (updates: Partial<WatcherConfig>) => void;
  onFilterToggle: (filterKey: string, value: boolean) => void;
  isPending: boolean;
}

type StaleTradeSettingsProps = Omit<OpportunityCostSectionProps, 'config' | 'walletId'> & { config: WatcherConfig };

const TighteningSettings = ({ config, onConfigUpdate }: StaleTradeSettingsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <HStack gap={3} align="flex-start">
      <Field label={t(`${TEXT}.tightenAfterBars`)}>
        <BoundedNumberInput
          min={1}
          max={50}
          isInteger
          value={String(config.timeTightenAfterBars ?? DEFAULT_TIGHTEN_AFTER_BARS)}
          onCommit={(timeTightenAfterBars) => onConfigUpdate({ timeTightenAfterBars })}
          size="xs"
        />
      </Field>
      <Field label={t(`${TEXT}.tightenPercentPerBar`)}>
        <Flex gap={2} align="center">
          <BoundedNumberInput
            min={1}
            max={20}
            value={config.timeTightenPercentPerBar ?? '5'}
            onCommit={(percent) => onConfigUpdate({ timeTightenPercentPerBar: percent.toString() })}
            size="xs"
          />
          <Text fontSize="sm">%</Text>
        </Flex>
      </Field>
    </HStack>
  );
};

const StaleTradeSettings = (props: StaleTradeSettingsProps): ReactElement => {
  const { t } = useTranslation();
  const { config, walletType, onConfigUpdate, onFilterToggle, isPending } = props;
  const isExchangeWallet = walletType === 'live' || walletType === 'testnet';

  return (
    <Stack gap={4}>
      <Field label={t(`${TEXT}.maxHoldingPeriod`)}>
        <Flex gap={2} align="center">
          <BoundedNumberInput
            min={5}
            max={100}
            isInteger
            value={String(config.maxHoldingPeriodBars ?? DEFAULT_MAX_HOLDING_BARS)}
            onCommit={(maxHoldingPeriodBars) => onConfigUpdate({ maxHoldingPeriodBars })}
            size="xs"
            w="100px"
          />
          <Text fontSize="sm" color="fg.muted">
            {t(`${TEXT}.bars`)}
          </Text>
        </Flex>
      </Field>

      <Field label={t(`${TEXT}.staleThreshold`)}>
        <Flex gap={2} align="center">
          <BoundedNumberInput
            min={0.1}
            max={5}
            step={0.1}
            value={config.stalePriceThresholdPercent ?? '0.5'}
            onCommit={(percent) => onConfigUpdate({ stalePriceThresholdPercent: percent.toString() })}
            size="xs"
            w="100px"
          />
          <Text fontSize="sm" color="fg.muted">%</Text>
        </Flex>
      </Field>

      <Field label={t(`${TEXT}.actionWhenStale`)}>
        <Select
          value={config.staleTradeAction ?? 'TIGHTEN_STOP'}
          options={[
            { value: 'ALERT_ONLY', label: t(`${TEXT}.alertOnly`) },
            { value: 'TIGHTEN_STOP', label: t(`${TEXT}.tightenStop`) },
            ...(isExchangeWallet ? [] : [{ value: 'AUTO_CLOSE', label: t(`${TEXT}.autoClose`) }]),
          ]}
          placeholder={t(`${TEXT}.chooseAction`)}
          onChange={(action) => onConfigUpdate({ staleTradeAction: action as WatcherConfig['staleTradeAction'] })}
          size="xs"
        />
      </Field>

      <FilterToggle
        label={t(`${TEXT}.timeBasedTightening.title`)}
        description={t(`${TEXT}.timeBasedTightening.description`)}
        checked={config.timeBasedStopTighteningEnabled ?? true}
        onChange={(value) => onFilterToggle('timeBasedStopTighteningEnabled', value)}
        disabled={isPending}
      />

      {config.timeBasedStopTighteningEnabled && <TighteningSettings {...props} />}
    </Stack>
  );
};

export const OpportunityCostSection = ({ config, walletId, onConfigUpdate, ...rest }: OpportunityCostSectionProps): ReactElement => {
  const { t } = useTranslation();

  const updateWalletConfig = (updates: Partial<WatcherConfig>): void => {
    if (walletId) onConfigUpdate(updates);
  };

  return (
    <FormSection
      title={
        <HStack gap={2}>
          <span>{t(`${TEXT}.title`)}</span>
          {config?.opportunityCostEnabled && (
            <Badge colorPalette="purple" variant="subtle" size="xs">
              {t('common.active')}
            </Badge>
          )}
        </HStack>
      }
      description={t(`${TEXT}.description`)}
    >
      <Stack gap={4}>
        <FormRow label={t(`${TEXT}.enable`)} helper={t(`${TEXT}.enableDescription`)}>
          <Switch
            checked={config?.opportunityCostEnabled ?? false}
            onCheckedChange={(opportunityCostEnabled) => updateWalletConfig({ opportunityCostEnabled })}
            disabled={rest.isPending}
          />
        </FormRow>

        {config?.opportunityCostEnabled && (
          <StaleTradeSettings {...rest} config={config} onConfigUpdate={updateWalletConfig} />
        )}
      </Stack>
    </FormSection>
  );
};
