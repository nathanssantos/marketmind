import { useToast } from '@renderer/hooks/useToast';
import { trpc } from '@renderer/utils/trpc';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

const SAVE_DEBOUNCE_MS = 300;

const SWITCH_NOTICES = [
  { field: 'trailingStopEnabled', on: 'trailingStopEnabled', off: 'trailingStopDisabled' },
  { field: 'manualTrailingActivatedLong', on: 'trailingLongActivated', off: 'trailingLongDeactivated' },
  { field: 'manualTrailingActivatedShort', on: 'trailingShortActivated', off: 'trailingShortDeactivated' },
] as const;

type TrailingFields = Record<string, unknown>;

interface SymbolTrailingUpdate {
  updateSoon: (fields: TrailingFields) => void;
  isPending: boolean;
}

export const useSymbolTrailingUpdate = (walletId: string, symbol: string): SymbolTrailingUpdate => {
  const { t } = useTranslation();
  const { success, info, error: toastError } = useToast();
  const utils = trpc.useUtils();
  const pendingFieldsRef = useRef<TrailingFields>({});
  const lastSentFieldsRef = useRef<TrailingFields>({});
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null);

  const { mutate, isPending } = trpc.trading.updateSymbolTrailingConfig.useMutation({
    onSuccess: () => {
      void utils.trading.getSymbolTrailingConfig.invalidate({ walletId, symbol });
      const sent = lastSentFieldsRef.current;
      for (const { field, on, off } of SWITCH_NOTICES.filter((notice) => notice.field in sent)) {
        const isOn = !!sent[field];
        (isOn ? success : info)(t(`positionTrailingStop.${isOn ? on : off}`, { symbol }), undefined, { symbol });
      }
      lastSentFieldsRef.current = {};
    },
    onError: (error) => {
      toastError(t('positionTrailingStop.activationFailed'), error.message);
    },
  });

  const mutateRef = useRef(mutate);
  useEffect(() => {
    mutateRef.current = mutate;
  });

  const updateSoon = useCallback((fields: TrailingFields) => {
    pendingFieldsRef.current = { ...pendingFieldsRef.current, ...fields };
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      lastSentFieldsRef.current = { ...pendingFieldsRef.current };
      mutateRef.current({ walletId, symbol, ...pendingFieldsRef.current });
      pendingFieldsRef.current = {};
    }, SAVE_DEBOUNCE_MS);
  }, [walletId, symbol]);

  return { updateSoon, isPending };
};
