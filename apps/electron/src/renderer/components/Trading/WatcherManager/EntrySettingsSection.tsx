import { Box, Grid, Stack, Text } from '@chakra-ui/react';
import { Callout, FormSection } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SliderWithValue } from './SliderWithValue';
import { SwitchRow } from './SwitchRow';

const TEXT = 'settings.algorithmicAutoTrading.entrySettings';

const ENTRY_LEVELS = [
  { upTo: 20, label: 'deepPullback' },
  { upTo: 50, label: 'pullback' },
  { upTo: 80, label: 'shallowPullback' },
  { upTo: 100, label: 'breakout' },
] as const;

const entryLevelLabel = (progressPercent: number): string =>
  ENTRY_LEVELS.find(({ upTo }) => progressPercent <= upTo)?.label ?? 'extendedBreakout';

export interface EntrySettingsSectionProps {
  maxFibonacciEntryProgressPercentLong: number;
  onEntryProgressLongChange: (value: number) => void;
  maxFibonacciEntryProgressPercentShort: number;
  onEntryProgressShortChange: (value: number) => void;
  minRiskRewardRatioLong: number;
  onMinRiskRewardLongChange: (value: number) => void;
  minRiskRewardRatioShort: number;
  onMinRiskRewardShortChange: (value: number) => void;
  dragSlEnabled: boolean;
  onDragSlEnabledChange: (enabled: boolean) => void;
  dragTpEnabled: boolean;
  onDragTpEnabledChange: (enabled: boolean) => void;
  slTightenOnly: boolean;
  onSlTightenOnlyChange: (enabled: boolean) => void;
}

interface SettingBlockProps {
  title: string;
  description: string;
  children: ReactNode;
}

const SettingBlock = ({ title, description, children }: SettingBlockProps): ReactElement => (
  <Box>
    <Text fontSize="sm" fontWeight="semibold" mb={2}>
      {title}
    </Text>
    <Text fontSize="xs" color="fg.muted" mb={4}>
      {description}
    </Text>
    {children}
  </Box>
);

interface SideSettingProps {
  side: 'long' | 'short';
  value: number;
  onChange: (value: number) => void;
}

const EntryLevelSetting = ({ side, value, onChange }: SideSettingProps): ReactElement => {
  const { t } = useTranslation();
  const levelName = t(`${TEXT}.entryLevel.${entryLevelLabel(value)}`);

  return (
    <SettingBlock title={t(`${TEXT}.entryLevel.${side}Title`)} description={t(`${TEXT}.entryLevel.description`)}>
      <SliderWithValue
        value={value}
        onChange={onChange}
        min={0}
        max={150}
        shownValue={`${value}% (${levelName})`}
        valueWidth="100px"
      />
    </SettingBlock>
  );
};

const MinRiskRewardSetting = ({ side, value, onChange }: SideSettingProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <SettingBlock title={t(`${TEXT}.minRR.${side}Title`)} description={t(`${TEXT}.minRR.${side}Description`)}>
      <SliderWithValue value={value} onChange={onChange} min={0.5} max={3} shownValue={value.toFixed(2)} />
    </SettingBlock>
  );
};

export const EntrySettingsSection = ({
  maxFibonacciEntryProgressPercentLong,
  onEntryProgressLongChange,
  maxFibonacciEntryProgressPercentShort,
  onEntryProgressShortChange,
  minRiskRewardRatioLong,
  onMinRiskRewardLongChange,
  minRiskRewardRatioShort,
  onMinRiskRewardShortChange,
  dragSlEnabled,
  onDragSlEnabledChange,
  dragTpEnabled,
  onDragTpEnabledChange,
  slTightenOnly,
  onSlTightenOnlyChange,
}: EntrySettingsSectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <FormSection title={t(`${TEXT}.title`)} description={t(`${TEXT}.description`)}>
      <Stack gap={6}>
        <Grid templateColumns="repeat(2, 1fr)" gap={4}>
          <EntryLevelSetting side="long" value={maxFibonacciEntryProgressPercentLong} onChange={onEntryProgressLongChange} />
          <EntryLevelSetting side="short" value={maxFibonacciEntryProgressPercentShort} onChange={onEntryProgressShortChange} />
        </Grid>

        <Grid templateColumns="repeat(2, 1fr)" gap={4}>
          <MinRiskRewardSetting side="long" value={minRiskRewardRatioLong} onChange={onMinRiskRewardLongChange} />
          <MinRiskRewardSetting side="short" value={minRiskRewardRatioShort} onChange={onMinRiskRewardShortChange} />
        </Grid>

        <Box>
          <Text fontSize="sm" fontWeight="semibold" mb={3}>
            {t(`${TEXT}.chartDrag.title`)}
          </Text>
          <Stack gap={3}>
            <SwitchRow
              label={t(`${TEXT}.chartDrag.dragSl`)}
              description={t(`${TEXT}.chartDrag.dragSlDescription`)}
              checked={dragSlEnabled}
              onChange={onDragSlEnabledChange}
            />
            {dragSlEnabled && (
              <SwitchRow
                label={t(`${TEXT}.chartDrag.slTightenOnly`)}
                description={t(`${TEXT}.chartDrag.slTightenOnlyDescription`)}
                checked={slTightenOnly}
                onChange={onSlTightenOnlyChange}
                pl={4}
              />
            )}
            <SwitchRow
              label={t(`${TEXT}.chartDrag.dragTp`)}
              description={t(`${TEXT}.chartDrag.dragTpDescription`)}
              checked={dragTpEnabled}
              onChange={onDragTpEnabledChange}
            />
          </Stack>
        </Box>

        <Callout tone="info" compact>
          {t(`${TEXT}.optimizedNote`)}
        </Callout>
      </Stack>
    </FormSection>
  );
};
