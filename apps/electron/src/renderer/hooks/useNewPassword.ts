import { useState } from 'react';

export interface NewPassword {
  password: string;
  confirmation: string;
  hasMismatch: boolean;
  setPassword: (password: string) => void;
  setConfirmation: (confirmation: string) => void;
  checkConfirmation: () => boolean;
}

export const useNewPassword = (): NewPassword => {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [hasMismatch, setHasMismatch] = useState(false);

  const checkConfirmation = (): boolean => {
    const isConfirmed = password === confirmation;
    setHasMismatch(!isConfirmed);
    return isConfirmed;
  };

  return { password, confirmation, hasMismatch, setPassword, setConfirmation, checkConfirmation };
};
