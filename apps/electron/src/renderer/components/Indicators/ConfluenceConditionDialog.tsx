import { VStack } from '@chakra-ui/react';
import type { ConfluenceCondition, UserIndicator } from '@marketmind/trading-core';
import { INDICATOR_CATALOG } from '@marketmind/trading-core';
import { getDefaultConfluenceWeight, type DialogControlProps } from '@marketmind/types';
import { FormDialog } from '@renderer/components/ui';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfluenceFields, type ConfluenceFieldsValue } from './fields/ConfluenceFields';
import { SelectField } from './fields/SelectField';

export interface ConfluenceConditionResult extends ConfluenceFieldsValue {
  mode: 'confluence-condition';
  userIndicatorId: string;
}

interface ConfluenceConditionDialogProps extends DialogControlProps {
  availableIndicators: UserIndicator[];
  initialCondition: Partial<ConfluenceCondition> | undefined;
  isLoading: boolean;
  onSubmit: (result: ConfluenceConditionResult) => void;
}

const conditionFieldsOf = ({
  timeframe = 'current',
  op = 'gt',
  threshold,
  tier = 'required',
  side = 'BOTH',
  weight,
}: Partial<ConfluenceCondition> = {}): ConfluenceFieldsValue => ({
  timeframe,
  op,
  threshold,
  tier,
  side,
  weight: weight && weight > 0 ? weight : getDefaultConfluenceWeight(timeframe),
});

export const ConfluenceConditionDialog = ({
  isOpen,
  onClose,
  availableIndicators,
  initialCondition,
  isLoading,
  onSubmit,
}: ConfluenceConditionDialogProps): ReactElement => {
  const { t } = useTranslation();
  const [userIndicatorId, setUserIndicatorId] = useState(initialCondition?.userIndicatorId ?? availableIndicators[0]?.id ?? '');
  const [condition, setCondition] = useState(() => conditionFieldsOf(initialCondition));
  const indicator = availableIndicators.find(({ id }) => id === userIndicatorId);
  const definition = indicator && INDICATOR_CATALOG[indicator.catalogType];

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      title={t('indicators.dialog.conditionTitle')}
      onSubmit={() => onSubmit({ mode: 'confluence-condition', userIndicatorId, ...condition })}
      isLoading={isLoading}
      submitDisabled={!userIndicatorId}
      size="md"
    >
      <VStack gap={4} align="stretch">
        <SelectField
          label={t('indicators.dialog.indicator')}
          value={userIndicatorId}
          options={availableIndicators.map(({ id, label }) => ({ value: id, label }))}
          onChange={setUserIndicatorId}
        />
        {definition && (
          <ConfluenceFields value={condition} availableOps={definition.conditionOps} onChange={setCondition} />
        )}
      </VStack>
    </FormDialog>
  );
};
