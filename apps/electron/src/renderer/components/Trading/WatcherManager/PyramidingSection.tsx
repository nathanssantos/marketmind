import { Box, Flex, Grid, Stack, Text } from '@chakra-ui/react';
import { Field, FormSection, Select } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { BoundedNumberInput } from './BoundedNumberInput';
import { fiboPresetOf, storedLevelsOfPreset } from './pyramidFiboPresets';
import { SwitchRow } from './SwitchRow';
import type { WatcherConfig } from './types';

const TEXT = 'settings.algorithmicAutoTrading.pyramiding';
const DEFAULT_MAX_ENTRIES = 5;
const DEFAULT_ADX_THRESHOLD = 25;

const TEXT_OF_MODE = {
  disabled: 'modeDisabled',
  static: 'modeStatic',
  dynamic: 'modeDynamic',
  fibonacci: 'modeFibonacci',
} as const;

const LABEL_OF_FIBO_PRESET = {
  default: 'fiboDefault',
  '1.618': 'fiboGolden',
  conservative: 'fiboConservative',
  moderate: 'fiboModerate',
  all: 'fiboAll',
} as const;

const DESCRIPTION_OF_FIBO_PRESET: Partial<Record<string, string>> = {
  '1.618': 'fiboGoldenDesc',
  conservative: 'fiboConservativeDesc',
  moderate: 'fiboModerateDesc',
  all: 'fiboAllDesc',
};

type EnabledMode = NonNullable<WatcherConfig['pyramidingMode']>;

export interface PyramidingSectionProps {
  config: WatcherConfig | undefined;
  walletId: string;
  onConfigUpdate: (updates: Partial<WatcherConfig>) => void;
  onFilterToggle: (filterKey: string, value: boolean) => void;
  isPending: boolean;
  isIB?: boolean;
}

interface PyramidSettingsProps extends Omit<PyramidingSectionProps, 'config' | 'walletId'> {
  config: WatcherConfig;
}

const GeneralSettings = ({ config, onConfigUpdate }: PyramidSettingsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box mt={4}>
      <Text fontSize="sm" fontWeight="medium" mb={2}>
        {t(`${TEXT}.generalSettings`)}
      </Text>
      <Grid templateColumns="1fr 1fr" gap={4}>
        <Box>
          <Text fontSize="xs" color="fg.muted" mb={1}>
            {t(`${TEXT}.maxEntries`)}
          </Text>
          <BoundedNumberInput
            min={2}
            max={10}
            isInteger
            value={String(config.maxPyramidEntries ?? DEFAULT_MAX_ENTRIES)}
            onCommit={(maxPyramidEntries) => onConfigUpdate({ maxPyramidEntries })}
            size="sm"
            w="80px"
          />
        </Box>
        <Box>
          <Text fontSize="xs" color="fg.muted" mb={1}>
            {t(`${TEXT}.scaleFactor`)}
          </Text>
          <Flex gap={2} align="center">
            <BoundedNumberInput
              min={0.1}
              max={1}
              step={0.05}
              value={config.pyramidScaleFactor ?? '0.80'}
              onCommit={(scaleFactor) => onConfigUpdate({ pyramidScaleFactor: scaleFactor.toFixed(2) })}
              size="sm"
              w="80px"
            />
            <Text fontSize="xs" color="fg.muted">
              {t(`${TEXT}.scaleFactorDesc`)}
            </Text>
          </Flex>
        </Box>
      </Grid>
    </Box>
  );
};

const DynamicSettings = ({ config, onConfigUpdate, onFilterToggle, isPending, isIB = false }: PyramidSettingsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box mt={4}>
      <Text fontSize="sm" fontWeight="medium" mb={2}>
        {t(`${TEXT}.dynamicIndicators`)}
      </Text>
      <Stack gap={2}>
        <SwitchRow
          label={t(`${TEXT}.useAdx`)}
          description={t(`${TEXT}.useAdxDesc`)}
          checked={config.pyramidUseAdx ?? true}
          onChange={(value) => onFilterToggle('pyramidUseAdx', value)}
          isDisabled={isPending}
          control={config.pyramidUseAdx && (
            <BoundedNumberInput
              min={15}
              max={50}
              isInteger
              value={String(config.pyramidAdxThreshold ?? DEFAULT_ADX_THRESHOLD)}
              onCommit={(pyramidAdxThreshold) => onConfigUpdate({ pyramidAdxThreshold })}
              size="sm"
              w="60px"
            />
          )}
        />
        <SwitchRow
          label={t(`${TEXT}.useAtr`)}
          description={t(`${TEXT}.useAtrDesc`)}
          checked={config.pyramidUseAtr ?? true}
          onChange={(value) => onFilterToggle('pyramidUseAtr', value)}
          isDisabled={isPending}
        />
        <SwitchRow
          label={t(`${TEXT}.useRsi`)}
          description={t(`${TEXT}.useRsiDesc`)}
          checked={config.pyramidUseRsi ?? false}
          onChange={(value) => onFilterToggle('pyramidUseRsi', value)}
          isDisabled={isPending}
        />
        <SwitchRow
          label={t(`${TEXT}.leverageAware`)}
          description={t(`${TEXT}.leverageAwareDesc`)}
          tag={t('common.futuresOnly')}
          checked={config.leverageAwarePyramid ?? true}
          onChange={(value) => onFilterToggle('leverageAwarePyramid', value)}
          isDisabled={isPending}
          isUnavailable={isIB}
        />
      </Stack>
    </Box>
  );
};

const FibonacciSettings = ({ config, onConfigUpdate }: PyramidSettingsProps): ReactElement => {
  const { t } = useTranslation();
  const preset = fiboPresetOf(config.pyramidFiboLevels);

  return (
    <Box mt={4}>
      <Field
        label={t(`${TEXT}.fiboLevels`)}
        helperText={t(`${TEXT}.${DESCRIPTION_OF_FIBO_PRESET[preset] ?? 'fiboLevelsDesc'}`)}
      >
        <Select
          value={preset}
          options={Object.entries(LABEL_OF_FIBO_PRESET).map(([value, label]) => ({ value, label: t(`${TEXT}.${label}`) }))}
          onChange={(chosen) => {
            const pyramidFiboLevels = storedLevelsOfPreset(chosen);
            if (pyramidFiboLevels) onConfigUpdate({ pyramidFiboLevels });
          }}
          size="sm"
        />
      </Field>
    </Box>
  );
};

export const PyramidingSection = ({ config, walletId, onConfigUpdate, ...actions }: PyramidingSectionProps): ReactElement => {
  const { t } = useTranslation();
  const mode = config?.pyramidingEnabled ? config.pyramidingMode ?? 'static' : 'disabled';

  const updateWalletConfig = (updates: Partial<WatcherConfig>): void => {
    if (walletId) onConfigUpdate(updates);
  };

  const changeMode = (value: string): void => updateWalletConfig(value === 'disabled'
    ? { pyramidingEnabled: false }
    : { pyramidingEnabled: true, pyramidingMode: value as EnabledMode });

  const settings = config && { ...actions, config, onConfigUpdate: updateWalletConfig };

  return (
    <FormSection title={t(`${TEXT}.title`)} description={t(`${TEXT}.description`)}>
      <Field label={t(`${TEXT}.modeLabel`)} helperText={t(`${TEXT}.${TEXT_OF_MODE[mode]}Desc`)}>
        <Select
          value={mode}
          options={Object.entries(TEXT_OF_MODE).map(([value, label]) => ({ value, label: t(`${TEXT}.${label}`) }))}
          onChange={changeMode}
          size="sm"
        />
      </Field>

      {settings && mode !== 'disabled' && (
        <>
          <GeneralSettings {...settings} />
          {mode === 'dynamic' && <DynamicSettings {...settings} />}
          {mode === 'fibonacci' && <FibonacciSettings {...settings} />}
        </>
      )}
    </FormSection>
  );
};
