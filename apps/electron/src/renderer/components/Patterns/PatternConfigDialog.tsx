import { VStack } from '@chakra-ui/react';
import type { PatternDefinition } from '@marketmind/trading-core';
import type { DialogControlProps, Kline } from '@marketmind/types';
import { FormDialog } from '@renderer/components/ui';
import type { UserPattern } from '@renderer/hooks/useUserPatterns';
import { useOnChange } from '@renderer/hooks/useOnChange';
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PatternConstraintsSection } from './PatternConstraintsSection';
import { PatternIdentityFields } from './PatternIdentityFields';
import { PatternParamsSection } from './PatternParamsSection';
import { canSavePattern, definitionOf, patternFormOf, type PatternForm } from './patternForm';

export interface PatternConfigDialogProps extends DialogControlProps {
  mode: 'create' | 'edit';
  pattern?: UserPattern;
  isLoading?: boolean;
  onSubmit: (definition: PatternDefinition) => void;
  previewKlines?: readonly Kline[];
}

export const PatternConfigDialog = ({
  isOpen,
  onClose,
  mode,
  pattern,
  isLoading = false,
  onSubmit,
  previewKlines,
}: PatternConfigDialogProps): ReactElement => {
  const { t } = useTranslation();
  const isEditing = mode === 'edit';
  const initialForm = useMemo(() => patternFormOf(isEditing ? pattern?.definition : undefined), [isEditing, pattern]);
  const [form, setForm] = useState(initialForm);

  useOnChange([isOpen, initialForm], () => {
    if (isOpen) setForm(initialForm);
  });

  const changeForm = (patch: Partial<PatternForm>): void => setForm((previous) => ({ ...previous, ...patch }));
  const canSave = canSavePattern(form);

  const submit = (): void => {
    if (canSave) onSubmit(definitionOf(form));
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? t('chart.patterns.edit') : t('chart.patterns.create')}
      size="lg"
      onSubmit={submit}
      submitDisabled={!canSave}
      isLoading={isLoading}
      submitLabel={isEditing ? t('common.save') : t('common.create')}
    >
      <VStack align="stretch" gap={4}>
        <PatternIdentityFields form={form} onChange={changeForm} />
        <PatternParamsSection form={form} onChange={changeForm} />
        <PatternConstraintsSection form={form} onChange={changeForm} previewKlines={previewKlines} />
      </VStack>
    </FormDialog>
  );
};
