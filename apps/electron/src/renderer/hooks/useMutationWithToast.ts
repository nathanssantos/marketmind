import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from './useToast';

export interface MutationLike<TInput, TResult> {
  mutateAsync: (input: TInput) => Promise<TResult>;
  isPending?: boolean;
}

export interface UseMutationWithToastOptions<TInput, TResult> {
  successKey?: string;
  failureKey: string;
  successValues?: Record<string, unknown>;
  failureValues?: Record<string, unknown>;
  onSuccess?: (result: TResult, input: TInput) => void;
  onError?: (err: unknown, input: TInput) => void;
}

export interface UseMutationWithToast<TInput, TResult> {
  run: (input: TInput) => Promise<TResult | null>;
  isPending: boolean;
}

export const useMutationWithToast = <TInput, TResult>(
  mutation: MutationLike<TInput, TResult>,
  options: UseMutationWithToastOptions<TInput, TResult>,
): UseMutationWithToast<TInput, TResult> => {
  const { t } = useTranslation();
  const toast = useToast();
  const [pendingFallback, setPendingFallback] = useState(false);

  const run = useCallback(async (input: TInput): Promise<TResult | null> => {
    setPendingFallback(true);
    try {
      const result = await mutation.mutateAsync(input);
      if (options.successKey) {
        toast.success(t(options.successKey, options.successValues ?? {}));
      }
      options.onSuccess?.(result, input);
      return result;
    } catch (err) {
      const description = err instanceof Error ? err.message : String(err);
      toast.error(t(options.failureKey, options.failureValues ?? {}), description);
      options.onError?.(err, input);
      return null;
    } finally {
      setPendingFallback(false);
    }
  }, [mutation, options, t, toast]);

  return {
    run,
    isPending: mutation.isPending ?? pendingFallback,
  };
};
