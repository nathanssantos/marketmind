import { useEffect } from 'react';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';

export const useDialogMount = (name: string, isOpen: boolean): void => {
  if (isOpen) perfMonitor.markDialogOpening(name);

  useEffect(() => {
    if (!isOpen) return;
    perfMonitor.recordDialogOpened(name);
    return () => perfMonitor.forgetDialogOpening(name);
  }, [name, isOpen]);
};
