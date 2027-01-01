import { FormRow, Switch } from '@renderer/components/ui';
import type { ComponentProps, ReactElement } from 'react';

interface SettingSwitchRowProps extends Pick<ComponentProps<typeof Switch>, 'checked' | 'onCheckedChange' | 'size'> {
  label: string;
  helper?: string;
  testId: string;
}

export const SettingSwitchRow = ({ label, helper, testId, ...switchProps }: SettingSwitchRowProps): ReactElement => (
  <FormRow label={label} helper={helper}>
    <Switch {...switchProps} aria-label={label} data-testid={testId} />
  </FormRow>
);
