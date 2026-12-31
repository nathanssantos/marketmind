import { useCallback } from 'react';
import { errorMessageOf } from '../utils/errorMessage';
import { useToast } from './useToast';

type ReportedAction = (action: () => Promise<unknown>, failureTitle: string) => Promise<void>;

export const useReportedAction = (): ReportedAction => {
  const { error: toastError } = useToast();

  return useCallback(async (action, failureTitle) => {
    try {
      await action();
    } catch (error) {
      toastError(failureTitle, errorMessageOf(error));
    }
  }, [toastError]);
};
