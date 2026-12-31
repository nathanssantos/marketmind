import { Box, Flex, HStack, Text, VStack, type BoxProps } from '@chakra-ui/react';
import { TimeframeSelector } from '@renderer/components/Chart/TimeframeSelector';
import { FormSection, Slider, Switch } from '@renderer/components/ui';
import type { TimeInterval } from '@marketmind/types';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { TRAILING_PERCENT_RANGES } from '@renderer/constants/defaults';

type ActivationMode = 'auto' | 'manual';

export interface TrailingStopSectionProps {
  trailingStopEnabled: boolean;
  onTrailingStopEnabledChange: (enabled: boolean) => void;
  indicatorInterval?: TimeInterval | null;
  onIndicatorIntervalChange?: (interval: TimeInterval) => void;
  onFollowTradeInterval?: () => void;
  trailingActivationPercentLong: number;
  onTrailingActivationPercentLongChange: (value: number) => void;
  trailingActivationPercentShort: number;
  onTrailingActivationPercentShortChange: (value: number) => void;
  trailingDistancePercentLong: number;
  onTrailingDistancePercentLongChange: (value: number) => void;
  trailingDistancePercentShort: number;
  onTrailingDistancePercentShortChange: (value: number) => void;
  trailingDistanceMode?: 'auto' | 'fixed';
  onTrailingDistanceModeChange?: (mode: 'auto' | 'fixed') => void;
  trailingStopOffsetPercent?: number;
  onTrailingStopOffsetPercentChange?: (value: number) => void;
  useAdaptiveTrailing: boolean;
  onUseAdaptiveTrailingChange: (enabled: boolean) => void;
  isPending: boolean;
  compact?: boolean;
  activationModeLong?: ActivationMode;
  onActivationModeLongChange?: (mode: ActivationMode) => void;
  activationModeShort?: ActivationMode;
  onActivationModeShortChange?: (mode: ActivationMode) => void;
}

interface RowTextProps {
  label: string;
  description?: string;
  compact: boolean;
}

const RowText = ({ label, description, compact }: RowTextProps): ReactElement => {
  const title = (
    <Text fontSize={compact ? 'xs' : 'sm'} fontWeight="medium">
      {label}
    </Text>
  );
  if (!description) return title;

  return (
    <Box>
      {title}
      {!compact && (
        <Text fontSize="xs" color="fg.muted">
          {description}
        </Text>
      )}
    </Box>
  );
};

const rowBox = (compact: boolean): Pick<BoxProps, 'p' | 'bg' | 'borderRadius'> => (compact ? { p: 2, bg: 'bg.subtle', borderRadius: 'md' } : {});

interface SwitchSettingProps extends RowTextProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  isPending: boolean;
}

const SwitchSetting = ({ checked, onChange, isPending, ...text }: SwitchSettingProps): ReactElement => (
  <HStack justify="space-between" {...rowBox(text.compact)}>
    <RowText {...text} />
    <Switch
      checked={checked}
      onCheckedChange={onChange}
      disabled={isPending}
      size={text.compact ? 'sm' : undefined}
    />
  </HStack>
);

interface ModeSettingProps<Mode extends string> extends RowTextProps {
  mode: Mode;
  options: { value: Mode; label: string }[];
  activeColor: string;
  onChange: (mode: Mode) => void;
}

const ModeSetting = <Mode extends string>({ mode, options, activeColor, onChange, ...text }: ModeSettingProps<Mode>): ReactElement => (
  <Box {...rowBox(text.compact)}>
    <Flex justify="space-between" align="center">
      <RowText {...text} />
      <HStack gap={1}>
        {options.map(({ value, label }) => (
          <Box
            key={value}
            as="button"
            px={2}
            py={0.5}
            fontSize="xs"
            fontWeight="semibold"
            borderRadius="full"
            cursor="pointer"
            bg={mode === value ? activeColor : 'bg.emphasized'}
            color={mode === value ? 'white' : 'fg.muted'}
            onClick={() => onChange(value)}
          >
            {label}
          </Box>
        ))}
      </HStack>
    </Flex>
  </Box>
);

interface RatioSettingProps extends RowTextProps {
  ratio: number;
  onChange: (ratio: number) => void;
  percentRange: { min: number; max: number };
  color: string;
}

const RatioSetting = ({ ratio, onChange, percentRange, color, ...text }: RatioSettingProps): ReactElement => {
  const percent = ratio * 100;

  return (
    <Box {...rowBox(text.compact)}>
      <Flex justify="space-between" align="center" mb={text.compact ? 1 : 2}>
        <RowText {...text} />
        <Text fontSize={text.compact ? 'xs' : 'sm'} fontWeight="bold" color={color}>
          {percent.toFixed(1)}%
        </Text>
      </Flex>
      <Slider
        value={[percent]}
        onValueChange={([changed = percent]) => onChange(changed / 100)}
        {...percentRange}
        step={0.1}
      />
    </Box>
  );
};

export const TrailingStopSection = ({
  trailingStopEnabled,
  onTrailingStopEnabledChange,
  trailingActivationPercentLong,
  onTrailingActivationPercentLongChange,
  trailingActivationPercentShort,
  onTrailingActivationPercentShortChange,
  trailingDistancePercentLong,
  onTrailingDistancePercentLongChange,
  trailingDistancePercentShort,
  onTrailingDistancePercentShortChange,
  trailingDistanceMode = 'fixed',
  onTrailingDistanceModeChange,
  trailingStopOffsetPercent = 0,
  onTrailingStopOffsetPercentChange,
  useAdaptiveTrailing,
  onUseAdaptiveTrailingChange,
  isPending,
  compact = false,
  indicatorInterval = '30m',
  onIndicatorIntervalChange,
  onFollowTradeInterval,
  activationModeLong = 'auto',
  onActivationModeLongChange,
  activationModeShort = 'auto',
  onActivationModeShortChange,
}: TrailingStopSectionProps): ReactElement => {
  const { t } = useTranslation();
  const text = (key: string): string => t(`watcherManager.trailingStop.${key}`);
  const activationModes: { value: ActivationMode; label: string }[] = [
    { value: 'auto', label: text('modeAuto') },
    { value: 'manual', label: text('modeManual') },
  ];

  const settings = (
    <>
      {onIndicatorIntervalChange && (
        <Box {...rowBox(compact)}>
          <Flex justify="space-between" align="center">
            <RowText label={text('indicatorInterval')} description={text('indicatorIntervalDescription')} compact={compact} />
            <TimeframeSelector
              selectedTimeframe={indicatorInterval}
              onTimeframeChange={onIndicatorIntervalChange}
              unsetOption={onFollowTradeInterval
                ? { label: text('sameAsTrade'), onSelect: onFollowTradeInterval }
                : undefined}
            />
          </Flex>
        </Box>
      )}

      {onActivationModeLongChange && (
        <ModeSetting
          label={text('activationModeLong')}
          compact={compact}
          mode={activationModeLong}
          options={activationModes}
          activeColor="trading.long"
          onChange={onActivationModeLongChange}
        />
      )}

      {onActivationModeShortChange && (
        <ModeSetting
          label={text('activationModeShort')}
          compact={compact}
          mode={activationModeShort}
          options={activationModes}
          activeColor="trading.short"
          onChange={onActivationModeShortChange}
        />
      )}

      {activationModeLong !== 'manual' && (
        <RatioSetting
          label={text('activationLong')}
          description={text('activationLongDescription')}
          compact={compact}
          ratio={trailingActivationPercentLong}
          onChange={onTrailingActivationPercentLongChange}
          percentRange={TRAILING_PERCENT_RANGES.activation}
          color="trading.long"
        />
      )}

      {activationModeShort !== 'manual' && (
        <RatioSetting
          label={text('activationShort')}
          description={text('activationShortDescription')}
          compact={compact}
          ratio={trailingActivationPercentShort}
          onChange={onTrailingActivationPercentShortChange}
          percentRange={TRAILING_PERCENT_RANGES.activation}
          color="trading.short"
        />
      )}

      {onTrailingDistanceModeChange && (
        <ModeSetting
          label={text('stopOffsetMode')}
          description={text(trailingDistanceMode === 'auto' ? 'stopOffsetModeAutoDescription' : 'stopOffsetModeFixedDescription')}
          compact={compact}
          mode={trailingDistanceMode}
          options={[
            { value: 'auto', label: text('stopOffsetModeAuto') },
            { value: 'fixed', label: text('stopOffsetModeFixed') },
          ]}
          activeColor="trading.info"
          onChange={onTrailingDistanceModeChange}
        />
      )}

      {trailingDistanceMode === 'fixed' && onTrailingStopOffsetPercentChange && (
        <RatioSetting
          label={text('stopOffsetPercent')}
          description={text('stopOffsetPercentDescription')}
          compact={compact}
          ratio={trailingStopOffsetPercent}
          onChange={onTrailingStopOffsetPercentChange}
          percentRange={TRAILING_PERCENT_RANGES.stopOffset}
          color="trading.info"
        />
      )}

      <RatioSetting
        label={text('trailingDistanceLong')}
        description={text('trailingDistanceLongDescription')}
        compact={compact}
        ratio={trailingDistancePercentLong}
        onChange={onTrailingDistancePercentLongChange}
        percentRange={TRAILING_PERCENT_RANGES.distance}
        color="trading.long"
      />

      <RatioSetting
        label={text('trailingDistanceShort')}
        description={text('trailingDistanceShortDescription')}
        compact={compact}
        ratio={trailingDistancePercentShort}
        onChange={onTrailingDistancePercentShortChange}
        percentRange={TRAILING_PERCENT_RANGES.distance}
        color="trading.short"
      />

      <SwitchSetting
        label={text('adaptiveMode')}
        description={text('adaptiveModeDescription')}
        compact={compact}
        checked={useAdaptiveTrailing}
        onChange={onUseAdaptiveTrailingChange}
        isPending={isPending}
      />
    </>
  );

  const content = (
    <VStack gap={compact ? 2 : 4} align="stretch">
      <SwitchSetting
        label={text('enabled')}
        description={text('enabledDescription')}
        compact={compact}
        checked={trailingStopEnabled}
        onChange={onTrailingStopEnabledChange}
        isPending={isPending}
      />
      {trailingStopEnabled && settings}
    </VStack>
  );

  if (compact) return <Box>{content}</Box>;

  return (
    <FormSection title={text('title')} description={text('description')}>
      {content}
    </FormSection>
  );
};
