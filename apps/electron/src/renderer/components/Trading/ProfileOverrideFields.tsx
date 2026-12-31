import { Box, HStack, Stack, Text } from '@chakra-ui/react';
import { Field, NumberInput, Select, Slider, Switch, type SelectProps } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isOverrideOn, numberOverride, textOverride, type ProfileOverrideActions } from './profileOverrides';

const FINE_STEP = 0.1;

interface OverrideRowProps {
  label: string;
  isActive: boolean;
  onToggle: (checked: boolean) => void;
  children?: ReactNode;
}

export const OverrideRow = ({ label, isActive, onToggle, children }: OverrideRowProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box>
      <HStack justify="space-between">
        <Box>
          <Text fontSize="sm" fontWeight="medium">{label}</Text>
          {!isActive && (
            <Text fontSize="xs" color="fg.muted">{t('tradingProfiles.overrides.usingGlobalDefault')}</Text>
          )}
        </Box>
        <Switch checked={isActive} onCheckedChange={onToggle} size="sm" />
      </HStack>
      {isActive && children && <Box mt={2}>{children}</Box>}
    </Box>
  );
};

interface OverrideFieldProps {
  actions: ProfileOverrideActions;
  name: string;
  label: string;
}

export type OverrideOption = { value: string } & ({ label: string } | { labelKey: string });

interface OverrideSelectProps extends OverrideFieldProps {
  fallback: string;
  options: OverrideOption[];
  size?: SelectProps['size'];
}

export const OverrideSelect = ({ actions, name, label, fallback, options, size = 'sm' }: OverrideSelectProps): ReactElement => {
  const { t } = useTranslation();
  const shownOptions = options.map((option) => ({
    value: option.value,
    label: 'labelKey' in option ? t(option.labelKey) : option.label,
  }));

  return (
    <OverrideRow label={label} isActive={actions.isActive(name)} onToggle={actions.toggleOverride(name, fallback)}>
      <Select
        value={textOverride(actions.overrides, name, fallback)}
        options={shownOptions}
        onChange={(value) => actions.setOverride(name, value)}
        size={size}
      />
    </OverrideRow>
  );
};

interface PercentSliderProps {
  percent: number;
  shownPercent: number | string;
  onChange: (percent: number) => void;
  min: number;
  max: number;
}

const PercentSlider = ({ percent, shownPercent, onChange, min, max }: PercentSliderProps): ReactElement => (
  <Stack gap={1}>
    <Slider
      value={[percent]}
      onValueChange={([changed = percent]) => onChange(changed)}
      min={min}
      max={max}
      step={FINE_STEP}
    />
    <Text fontSize="xs" color="fg.muted" textAlign="right">{shownPercent}%</Text>
  </Stack>
);

interface OverrideSliderProps extends OverrideFieldProps {
  fallback: number;
  min: number;
  max: number;
  value?: number;
  decimals?: number;
}

export const OverrideSlider = ({
  actions,
  name,
  label,
  fallback,
  min,
  max,
  value = numberOverride(actions.overrides, name, fallback),
  decimals,
}: OverrideSliderProps): ReactElement => (
  <OverrideRow label={label} isActive={actions.isActive(name)} onToggle={actions.toggleOverride(name, fallback)}>
    <PercentSlider
      percent={value}
      shownPercent={decimals === undefined ? value : value.toFixed(decimals)}
      onChange={(changed) => actions.setOverride(name, changed)}
      min={min}
      max={max}
    />
  </OverrideRow>
);

interface RatioOverrideSliderProps extends OverrideFieldProps {
  fallbackRatio: number;
  percentRange: { min: number; max: number };
}

export const RatioOverrideSlider = ({ actions, name, label, fallbackRatio, percentRange }: RatioOverrideSliderProps): ReactElement => {
  const percent = numberOverride(actions.overrides, name, fallbackRatio) * 100;

  return (
    <OverrideRow label={label} isActive={actions.isActive(name)} onToggle={actions.toggleOverride(name, fallbackRatio)}>
      <PercentSlider
        percent={percent}
        shownPercent={percent.toFixed(1)}
        onChange={(changed) => actions.setOverride(name, changed / 100)}
        {...percentRange}
      />
    </OverrideRow>
  );
};

interface OverrideSwitchProps extends OverrideFieldProps {
  children?: ReactNode;
}

export const OverrideSwitch = ({ actions, name, label, children }: OverrideSwitchProps): ReactElement => {
  const { t } = useTranslation();
  const isOn = isOverrideOn(actions.overrides, name);

  const control = (
    <Switch checked={isOn} onCheckedChange={(checked) => actions.setOverride(name, checked)} size="sm">
      <Text fontSize="xs">{isOn ? t('common.enabled') : t('common.disabled')}</Text>
    </Switch>
  );

  return (
    <OverrideRow label={label} isActive={actions.isActive(name)} onToggle={actions.toggleOverride(name, true)}>
      {children ? (
        <Stack gap={2}>
          {control}
          {isOn && children}
        </Stack>
      ) : control}
    </OverrideRow>
  );
};

interface NumberOverrideInputProps {
  actions: ProfileOverrideActions;
  name: string;
  fallback: number;
  min: number;
  max: number;
  step?: number;
}

export const NumberOverrideInput = ({ actions, name, fallback, min, max, step }: NumberOverrideInputProps): ReactElement => (
  <NumberInput
    size="sm"
    value={numberOverride(actions.overrides, name, fallback)}
    onChange={({ target }) => actions.setOverride(name, target.value ? Number(target.value) : fallback)}
    min={min}
    max={max}
    step={step}
    px={3}
  />
);

export const NumberOverrideField = ({ label, ...input }: NumberOverrideInputProps & { label: string }): ReactElement => (
  <Field label={label}>
    <NumberOverrideInput {...input} />
  </Field>
);
