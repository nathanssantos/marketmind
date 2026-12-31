import type { ConfluenceCondition, UserIndicator } from '@marketmind/trading-core';
import type { DialogControlProps } from '@marketmind/types';
import type { ReactElement } from 'react';
import { ConfluenceConditionDialog, type ConfluenceConditionResult } from './ConfluenceConditionDialog';
import { IndicatorFormDialog, type IndicatorFormResult } from './IndicatorFormDialog';

export type IndicatorConfigResult = IndicatorFormResult | ConfluenceConditionResult;

export interface IndicatorConfigDialogProps extends DialogControlProps {
  mode: IndicatorConfigResult['mode'];
  instance?: UserIndicator;
  availableIndicators?: UserIndicator[];
  initialCondition?: Partial<ConfluenceCondition>;
  isLoading?: boolean;
  onSubmit: (result: IndicatorConfigResult) => void;
}

export const IndicatorConfigDialog = ({
  mode,
  instance,
  availableIndicators = [],
  initialCondition,
  isLoading = false,
  ...dialog
}: IndicatorConfigDialogProps): ReactElement =>
  mode === 'confluence-condition' ? (
    <ConfluenceConditionDialog
      {...dialog}
      availableIndicators={availableIndicators}
      initialCondition={initialCondition}
      isLoading={isLoading}
    />
  ) : (
    <IndicatorFormDialog {...dialog} indicator={mode === 'edit' ? instance : undefined} isLoading={isLoading} />
  );
