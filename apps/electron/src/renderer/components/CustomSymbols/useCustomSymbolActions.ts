import type { RouterInputs, RouterOutputs } from '@renderer/services/trpc';
import { useBackendCustomSymbols } from '@renderer/hooks/useBackendCustomSymbols';
import { toaster } from '@renderer/utils/toaster';
import { useTranslation } from 'react-i18next';

interface CustomSymbolActions {
  customSymbols: RouterOutputs['customSymbol']['list'] | undefined;
  isCreating: boolean;
  isDeleting: boolean;
  isRebalancing: boolean;
  create: (input: RouterInputs['customSymbol']['create']) => Promise<boolean>;
  remove: (id: number) => Promise<boolean>;
  rebalance: (id: number) => Promise<boolean>;
}

export const useCustomSymbolActions = (): CustomSymbolActions => {
  const { t } = useTranslation();
  const { customSymbols, createCustomSymbol, deleteCustomSymbol, rebalanceCustomSymbol } = useBackendCustomSymbols();

  const succeeds = async (request: Promise<unknown>): Promise<boolean> => {
    try {
      await request;
      return true;
    } catch (error) {
      toaster.create({ title: t('common.error'), description: String(error), type: 'error' });
      return false;
    }
  };

  return {
    customSymbols: customSymbols.data,
    isCreating: createCustomSymbol.isPending,
    isDeleting: deleteCustomSymbol.isPending,
    isRebalancing: rebalanceCustomSymbol.isPending,
    create: (input) => succeeds(createCustomSymbol.mutateAsync(input)),
    remove: (id) => succeeds(deleteCustomSymbol.mutateAsync(id)),
    rebalance: (id) => succeeds(rebalanceCustomSymbol.mutateAsync(id)),
  };
};
