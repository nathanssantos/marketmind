import type { MutationHandle } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import { useTranslation } from 'react-i18next';
import { useToast } from './useToast';

interface SaveAutoTradingConfigOptions {
  reload?: () => void;
  onSaved?: () => void;
}

export const useSaveAutoTradingConfig = ({ reload, onSaved }: SaveAutoTradingConfigOptions = {}): MutationHandle<'autoTrading', 'updateConfig'> => {
  const { t } = useTranslation();
  const { error: toastError } = useToast();
  const utils = trpc.useUtils();
  const reloadConfig = reload ?? (() => void utils.autoTrading.getConfig.invalidate());

  return trpc.autoTrading.updateConfig.useMutation({
    onSuccess: () => {
      reloadConfig();
      onSaved?.();
    },
    onError: (error) => {
      reloadConfig();
      toastError(t('watcherManager.saveFailed'), error.message);
    },
  });
};
