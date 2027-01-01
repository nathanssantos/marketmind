import type { ReactElement } from 'react';
import { AUTH_UI } from '../../utils/auth';
import { Field, Input } from '../ui';

interface AuthEmailFieldProps {
  label: string;
  value: string;
  onChange: (email: string) => void;
}

export const AuthEmailField = ({ label, value, onChange }: AuthEmailFieldProps): ReactElement => (
  <Field label={label}>
    <Input
      type="email"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={AUTH_UI.EMAIL_PLACEHOLDER}
      required
      autoFocus
    />
  </Field>
);
