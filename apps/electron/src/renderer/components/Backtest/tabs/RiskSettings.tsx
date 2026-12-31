import { HStack, Text } from '@chakra-ui/react';
import { Field, NumberInput, Switch } from '@renderer/components/ui';
import type { SimpleBacktestInput } from '@marketmind/types';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { SetField } from '../BacktestForm';

type SettingsOfType<V> = {
  [K in keyof SimpleBacktestInput]-?: V extends SimpleBacktestInput[K] ? K : never;
}[keyof SimpleBacktestInput];

interface NumberSettingProps {
  name: SettingsOfType<number>;
  value: number;
  setField: SetField;
  min: number;
  max?: number;
  step: number;
  error?: string;
  helperText?: string;
  disabled?: boolean;
}

export const NumberSetting = ({ name, value, setField, error, helperText, ...input }: NumberSettingProps): ReactElement => {
  const { t } = useTranslation();
  return (
    <Field label={t(`backtest.risk.${name}`)} invalid={!!error} errorText={error} helperText={helperText}>
      <NumberInput
        value={value}
        onChange={(e) => setField(name, Number(e.target.value))}
        size="sm"
        {...input}
      />
    </Field>
  );
};

interface ToggleSettingProps {
  name: SettingsOfType<boolean>;
  checked: boolean;
  setField: SetField;
}

export const ToggleSetting = ({ name, checked, setField }: ToggleSettingProps): ReactElement => {
  const { t } = useTranslation();
  return (
    <HStack justify="space-between">
      <Text fontSize="xs">{t(`backtest.risk.${name}`)}</Text>
      <Switch checked={checked} onCheckedChange={(v) => setField(name, v)} />
    </HStack>
  );
};
