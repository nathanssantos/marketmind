import { Box, HStack, Text } from '@chakra-ui/react';
import type { PatternParamDef } from '@marketmind/trading-core';
import { Field, Input, NumberInput } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PatternRowsSection, RemoveRowButton } from './PatternRowsSection';
import type { PatternFormSectionProps } from './patternForm';

export const PatternParamsSection = ({ form: { params }, onChange }: PatternFormSectionProps): ReactElement => {
  const { t } = useTranslation();

  const addParam = (): void => onChange({
    params: [...params, { key: `p${params.length + 1}`, label: t('chart.patterns.dialog.newParam'), type: 'number', default: 1 }],
  });

  const changeParam = (index: number, param: PatternParamDef): void => onChange({ params: params.with(index, param) });

  return (
    <PatternRowsSection
      title={t('chart.patterns.dialog.params')}
      addLabel={t('chart.patterns.dialog.addParam')}
      onAdd={addParam}
    >
      {params.length === 0 && (
        <Text fontSize="xs" color="fg.muted">
          {t('chart.patterns.dialog.paramsEmpty')}
        </Text>
      )}
      {params.map((param, index) => (
        <HStack key={index} gap={2} align="flex-start">
          <Field label={t('chart.patterns.dialog.paramKey')}>
            <Input value={param.key} onChange={(e) => changeParam(index, { ...param, key: e.target.value })} placeholder="wickRatio" />
          </Field>
          <Field label={t('chart.patterns.dialog.paramLabel')}>
            <Input value={param.label} onChange={(e) => changeParam(index, { ...param, label: e.target.value })} placeholder={t('chart.patterns.dialog.paramLabelPlaceholder')} />
          </Field>
          <Field label={t('chart.patterns.dialog.paramDefault')}>
            <NumberInput
              value={String(param.default)}
              onChange={(e) => changeParam(index, { ...param, default: Number(e.target.value) || 0 })}
            />
          </Field>
          <Box pt={6}>
            <RemoveRowButton label={t('chart.patterns.dialog.removeParam')} onRemove={() => onChange({ params: params.toSpliced(index, 1) })} />
          </Box>
        </HStack>
      ))}
    </PatternRowsSection>
  );
};
