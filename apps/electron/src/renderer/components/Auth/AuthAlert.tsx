import type { ReactElement, ReactNode } from 'react';
import { Alert } from '../ui';

interface AuthAlertProps {
  status: 'success' | 'error';
  children: ReactNode;
}

export const AuthAlert = ({ status, children }: AuthAlertProps): ReactElement => (
  <Alert.Root status={status} size="sm">
    <Alert.Indicator />
    <Alert.Description>{children}</Alert.Description>
  </Alert.Root>
);
