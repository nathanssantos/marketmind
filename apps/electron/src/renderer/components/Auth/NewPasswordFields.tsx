import type { ReactElement } from 'react';
import type { NewPassword } from '../../hooks/useNewPassword';
import { AUTH_UI } from '../../utils/auth';
import { Field, PasswordInput, PasswordStrengthMeter } from '../ui';

interface NewPasswordFieldsProps {
  newPassword: NewPassword;
  passwordLabel: string;
  confirmationLabel: string;
  autoFocus?: boolean;
}

export const NewPasswordFields = ({
  newPassword,
  passwordLabel,
  confirmationLabel,
  autoFocus,
}: NewPasswordFieldsProps): ReactElement => {
  const { password, confirmation, setPassword, setConfirmation } = newPassword;

  return (
    <>
      <Field label={passwordLabel}>
        <PasswordInput
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={AUTH_UI.SHORTEST_PASSWORD}
          autoFocus={autoFocus}
        />
        <PasswordStrengthMeter password={password} />
      </Field>

      <Field label={confirmationLabel}>
        <PasswordInput
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          required
          minLength={AUTH_UI.SHORTEST_PASSWORD}
        />
      </Field>
    </>
  );
};
