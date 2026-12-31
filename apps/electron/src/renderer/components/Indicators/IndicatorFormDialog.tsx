import { VStack } from '@chakra-ui/react';
import type { IndicatorParamValue, UserIndicator } from '@marketmind/trading-core';
import { INDICATOR_CATALOG } from '@marketmind/trading-core';
import type { DialogControlProps } from '@marketmind/types';
import { Field, FormDialog, Input } from '@renderer/components/ui';
import { useOnChange } from '@renderer/hooks/useOnChange';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ParamFields } from './fields/ParamFields';
import { SelectField } from './fields/SelectField';
import { ThresholdsFields } from './fields/ThresholdsFields';
import { indicatorFormOf, withCatalogType, withParam, type IndicatorParams } from './indicatorForm';

interface IndicatorCreateResult {
  mode: 'create';
  catalogType: string;
  label: string;
  params: IndicatorParams;
}

interface IndicatorEditResult {
  mode: 'edit';
  id: string;
  label: string;
  params: IndicatorParams;
}

export type IndicatorFormResult = IndicatorCreateResult | IndicatorEditResult;

interface IndicatorFormDialogProps extends DialogControlProps {
  indicator: UserIndicator | undefined;
  isLoading: boolean;
  onSubmit: (result: IndicatorFormResult) => void;
}

export const IndicatorFormDialog = ({ isOpen, onClose, indicator, isLoading, onSubmit }: IndicatorFormDialogProps): ReactElement => {
  const { t } = useTranslation();
  const [form, setForm] = useState(() => indicatorFormOf(indicator));
  const { catalogType, params } = form;
  const label = form.label.trim();
  const definition = INDICATOR_CATALOG[catalogType];

  useOnChange([isOpen, indicator], () => {
    if (isOpen) setForm(indicatorFormOf(indicator));
  });

  const changeParam = (key: string, value: IndicatorParamValue): void => setForm((previous) => withParam(previous, key, value));

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      title={indicator ? t('indicators.dialog.editTitle') : t('indicators.dialog.createTitle')}
      onSubmit={() => onSubmit(indicator ? { mode: 'edit', id: indicator.id, label, params } : { mode: 'create', catalogType, label, params })}
      isLoading={isLoading}
      submitDisabled={!label}
      size="md"
    >
      <VStack gap={4} align="stretch">
        {!indicator && (
          <SelectField
            label={t('indicators.dialog.type')}
            value={catalogType}
            options={Object.values(INDICATOR_CATALOG).map(({ type, labelKey }) => ({
              value: type,
              label: t(labelKey, { defaultValue: type }),
            }))}
            onChange={(type) => setForm((previous) => withCatalogType(previous, type))}
          />
        )}

        <Field label={t('indicators.dialog.label')}>
          <Input
            value={form.label}
            onChange={(e) => setForm((previous) => ({ ...previous, label: e.target.value, isLabelTyped: true }))}
            placeholder={t('indicators.dialog.labelPlaceholder')}
            size="xs"
          />
        </Field>

        {definition && (
          <>
            <ParamFields params={definition.params} values={params} onChange={changeParam} />
            <ThresholdsFields definition={definition} values={params} onChange={changeParam} />
          </>
        )}
      </VStack>
    </FormDialog>
  );
};
