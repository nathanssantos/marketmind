import { Field, FormSection, Select } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

type TradingMode = 'auto' | 'semi_assisted';

interface TradingModeSectionProps {
  mode: TradingMode;
  onModeChange: (mode: TradingMode) => void;
}

export const TradingModeSection = ({ mode, onModeChange }: TradingModeSectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <FormSection
      title={t('trading.mode.title')}
      description={mode === 'auto' ? t('trading.mode.autoDescription') : t('trading.mode.semiAssistedDescription')}
    >
      <Field label={t('trading.mode.label')}>
        <Select
          value={mode}
          options={[
            { value: 'auto', label: t('trading.mode.auto') },
            { value: 'semi_assisted', label: t('trading.mode.semiAssisted') },
          ]}
          onChange={(chosen) => onModeChange(chosen as TradingMode)}
          size="xs"
        />
      </Field>
    </FormSection>
  );
};
