import type { MarketType, TimeInterval } from '@marketmind/types';
import { DEFAULT_TIMEFRAME } from '@renderer/constants/defaults';
import { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import { useState } from 'react';
import { useWatcherReports } from './useWatcherReports';

interface AddWatcherForm {
  isBulkMode: boolean;
  symbol: string;
  bulkSymbols: string[];
  interval: TimeInterval;
  marketType: MarketType;
  usesWalletDefault: boolean;
  profileId: string | null;
}

interface AddWatcherFormOptions {
  walletId: string;
  onClose: () => void;
}

export interface AddWatcherFormControls {
  form: AddWatcherForm;
  change: (changes: Partial<AddWatcherForm>) => void;
  isStarting: boolean;
  canSubmit: boolean;
  submit: () => Promise<void>;
  close: () => void;
}

const INITIAL_FORM: AddWatcherForm = {
  isBulkMode: false,
  symbol: 'BTCUSDT',
  bulkSymbols: [],
  interval: DEFAULT_TIMEFRAME,
  marketType: 'FUTURES',
  usesWalletDefault: true,
  profileId: null,
};

export const useAddWatcherForm = ({ walletId, onClose }: AddWatcherFormOptions): AddWatcherFormControls => {
  const { startWatcher, startWatchersBulk, isStartingWatcher, isStartingWatchersBulk } = useBackendAutoTrading(walletId);
  const { reportStart } = useWatcherReports();
  const [form, setForm] = useState(INITIAL_FORM);

  const { isBulkMode, bulkSymbols, interval, marketType } = form;
  const symbol = form.symbol.trim().toUpperCase();
  const profileId = form.usesWalletDefault ? undefined : form.profileId ?? undefined;
  const hasSymbols = isBulkMode ? bulkSymbols.length > 0 : symbol !== '';
  const isStarting = isStartingWatcher || isStartingWatchersBulk;

  const close = (): void => {
    onClose();
    setForm(INITIAL_FORM);
  };

  const submit = async (): Promise<void> => {
    if (!hasSymbols) return;
    await reportStart(async () => {
      if (isBulkMode) await startWatchersBulk(bulkSymbols, interval, profileId, marketType);
      else await startWatcher(symbol, interval, profileId, marketType);
      close();
    });
  };

  return {
    form,
    change: (changes) => setForm((current) => ({ ...current, ...changes })),
    isStarting,
    canSubmit: hasSymbols && !isStarting,
    submit,
    close,
  };
};
