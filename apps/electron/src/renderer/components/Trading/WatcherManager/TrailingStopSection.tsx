import { Box, VStack } from '@chakra-ui/react';
import { FormSection } from '@renderer/components/ui';
import { TRAILING_PERCENT_RANGES } from '@renderer/constants/defaults';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { IntervalSetting, ModeSetting, RatioSetting, SwitchSetting } from './TrailingStopRows';
import type { ActivationMode, TrailingStopSettingChange, TrailingStopSettings } from './trailingStopSettings';

const SIDES = [
  { side: 'Long', color: 'trading.long' },
  { side: 'Short', color: 'trading.short' },
] as const;

interface TrailingStopSectionProps {
  settings: TrailingStopSettings;
  onChange: TrailingStopSettingChange;
  isPending: boolean;
  compact?: boolean;
  canFollowTradeInterval?: boolean;
}

const TrailingStopDetails = ({ settings, onChange, isPending, compact = false, canFollowTradeInterval }: TrailingStopSectionProps): ReactElement => {
  const { t } = useTranslation();
  const text = (key: string): string => t(`watcherManager.trailingStop.${key}`);
  const activationModes: { value: ActivationMode; label: string }[] = [
    { value: 'auto', label: text('modeAuto') },
    { value: 'manual', label: text('modeManual') },
  ];

  return (
    <>
      <IntervalSetting
        label={text('indicatorInterval')}
        description={text('indicatorIntervalDescription')}
        compact={compact}
        selectedTimeframe={settings.indicatorInterval}
        onTimeframeChange={(interval) => onChange('indicatorInterval', interval)}
        unsetOption={canFollowTradeInterval
          ? { label: text('sameAsTrade'), onSelect: () => onChange('indicatorInterval', null) }
          : undefined}
      />

      {SIDES.map(({ side, color }) => (
        <ModeSetting
          key={side}
          label={text(`activationMode${side}`)}
          compact={compact}
          mode={settings[`trailingActivationMode${side}`]}
          options={activationModes}
          activeColor={color}
          onChange={(mode) => onChange(`trailingActivationMode${side}`, mode)}
        />
      ))}

      {SIDES.filter(({ side }) => settings[`trailingActivationMode${side}`] !== 'manual').map(({ side, color }) => (
        <RatioSetting
          key={side}
          label={text(`activation${side}`)}
          description={text(`activation${side}Description`)}
          compact={compact}
          ratio={settings[`trailingActivationPercent${side}`]}
          onChange={(ratio) => onChange(`trailingActivationPercent${side}`, ratio)}
          percentRange={TRAILING_PERCENT_RANGES.activation}
          color={color}
        />
      ))}

      <ModeSetting
        label={text('stopOffsetMode')}
        description={text(settings.trailingDistanceMode === 'auto' ? 'stopOffsetModeAutoDescription' : 'stopOffsetModeFixedDescription')}
        compact={compact}
        mode={settings.trailingDistanceMode}
        options={[
          { value: 'auto', label: text('stopOffsetModeAuto') },
          { value: 'fixed', label: text('stopOffsetModeFixed') },
        ]}
        activeColor="trading.info"
        onChange={(mode) => onChange('trailingDistanceMode', mode)}
      />

      {settings.trailingDistanceMode === 'fixed' && (
        <RatioSetting
          label={text('stopOffsetPercent')}
          description={text('stopOffsetPercentDescription')}
          compact={compact}
          ratio={settings.trailingStopOffsetPercent}
          onChange={(ratio) => onChange('trailingStopOffsetPercent', ratio)}
          percentRange={TRAILING_PERCENT_RANGES.stopOffset}
          color="trading.info"
        />
      )}

      {SIDES.map(({ side, color }) => (
        <RatioSetting
          key={side}
          label={text(`trailingDistance${side}`)}
          description={text(`trailingDistance${side}Description`)}
          compact={compact}
          ratio={settings[`trailingDistancePercent${side}`]}
          onChange={(ratio) => onChange(`trailingDistancePercent${side}`, ratio)}
          percentRange={TRAILING_PERCENT_RANGES.distance}
          color={color}
        />
      ))}

      <SwitchSetting
        label={text('adaptiveMode')}
        description={text('adaptiveModeDescription')}
        compact={compact}
        checked={settings.useAdaptiveTrailing}
        onChange={(checked) => onChange('useAdaptiveTrailing', checked)}
        isPending={isPending}
      />
    </>
  );
};

export const TrailingStopSection = (props: TrailingStopSectionProps): ReactElement => {
  const { t } = useTranslation();
  const { settings, onChange, isPending, compact = false } = props;

  const content = (
    <VStack gap={compact ? 2 : 4} align="stretch">
      <SwitchSetting
        label={t('watcherManager.trailingStop.enabled')}
        description={t('watcherManager.trailingStop.enabledDescription')}
        compact={compact}
        checked={settings.trailingStopEnabled}
        onChange={(checked) => onChange('trailingStopEnabled', checked)}
        isPending={isPending}
      />
      {settings.trailingStopEnabled && <TrailingStopDetails {...props} />}
    </VStack>
  );

  if (compact) return <Box>{content}</Box>;

  return (
    <FormSection title={t('watcherManager.trailingStop.title')} description={t('watcherManager.trailingStop.description')}>
      {content}
    </FormSection>
  );
};
