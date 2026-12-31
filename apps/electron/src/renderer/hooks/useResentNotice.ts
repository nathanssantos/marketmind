import { useState } from 'react';
import { AUTH_UI } from '../utils/auth';

interface ResentNotice {
  isResent: boolean;
  resend: () => Promise<void>;
}

export const useResentNotice = (send: () => Promise<unknown>): ResentNotice => {
  const [isResent, setIsResent] = useState(false);

  const resend = async (): Promise<void> => {
    try {
      await send();
    } catch {
      return;
    }
    setIsResent(true);
    setTimeout(() => setIsResent(false), AUTH_UI.RESEND_TIMEOUT_MS);
  };

  return { isResent, resend };
};
