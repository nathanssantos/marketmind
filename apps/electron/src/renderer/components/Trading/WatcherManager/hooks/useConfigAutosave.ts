import { useSaveAutoTradingConfig } from '@renderer/hooks/useSaveAutoTradingConfig';
import { useToast } from '@renderer/hooks/useToast';
import { trpc } from '@renderer/utils/trpc';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SAVE_DEBOUNCE_MS } from '../constants';

type ConfigChanges = Record<string, unknown>;

interface ConfigAutosave {
  saveSoon: (changes: ConfigChanges) => void;
  isSaving: boolean;
}

export const useConfigAutosave = (walletId: string): ConfigAutosave => {
  const { t } = useTranslation();
  const { success, info } = useToast();
  const utils = trpc.useUtils();
  const pendingChanges = useRef<ConfigChanges>({});
  const lastSentChanges = useRef<ConfigChanges>({});
  const debounce = useRef<ReturnType<typeof setTimeout>>(null);

  const reloadConfigWhenIdle = (): void => {
    if (Object.keys(pendingChanges.current).length > 0) return;
    void utils.autoTrading.getConfig.invalidate({ walletId });
  };

  const announceTrailingSwitch = (): void => {
    const { trailingStopEnabled } = lastSentChanges.current;
    lastSentChanges.current = {};
    if (trailingStopEnabled === undefined) return;
    const notice = trailingStopEnabled ? 'trailingStopEnabled' : 'trailingStopDisabled';
    (trailingStopEnabled ? success : info)(t(`positionTrailingStop.${notice}`, { symbol: t('watcherManager.trailingStop.global') }));
  };

  const { mutate, isPending } = useSaveAutoTradingConfig({ reload: reloadConfigWhenIdle, onSaved: announceTrailingSwitch });
  const mutateRef = useRef(mutate);
  useEffect(() => {
    mutateRef.current = mutate;
  });

  const saveSoon = useCallback((changes: ConfigChanges): void => {
    if (!walletId) return;
    void utils.autoTrading.getConfig.cancel({ walletId });
    utils.autoTrading.getConfig.setData({ walletId }, (stored) => (stored ? { ...stored, ...changes } : stored));
    pendingChanges.current = { ...pendingChanges.current, ...changes };
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      const batch = pendingChanges.current;
      pendingChanges.current = {};
      lastSentChanges.current = batch;
      mutateRef.current({ walletId, ...batch });
    }, SAVE_DEBOUNCE_MS);
  }, [walletId, utils]);

  return { saveSoon, isSaving: isPending };
};
