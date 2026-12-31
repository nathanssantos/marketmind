import { useCallback, useEffect, useRef } from 'react';
import type { AutoTradingLogEntryPayload } from '@marketmind/types';
import { trpc } from '../utils/trpc';
import { useEditableValue } from './useEditableValue';
import { useLiveStream } from './useLiveStream';
import { useWalletStreamSubscription } from './socket';

export type FrontendLogEntry = AutoTradingLogEntryPayload;

const MAX_LOGS = 500;
const NO_LOGS: FrontendLogEntry[] = [];

export const useAutoTradingLogs = (
  walletId: string,
  enabled = true,
): { logs: FrontendLogEntry[]; clearLogs: () => void } => {
  const { data: initialLogs } = trpc.autoTrading.getRecentLogs.useQuery(
    { walletId, limit: 100 },
    { enabled: !!walletId && enabled },
  );

  const logsRef = useRef<FrontendLogEntry[]>([]);
  const [logs, setLogs] = useEditableValue(initialLogs ?? NO_LOGS);

  useEffect(() => {
    logsRef.current = initialLogs ?? NO_LOGS;
  }, [initialLogs]);

  useWalletStreamSubscription('autoTradingLogs', enabled && walletId ? walletId : undefined);

  const recordEntry = useCallback((entry: FrontendLogEntry) => {
    logsRef.current = [...logsRef.current, entry].slice(-MAX_LOGS);
  }, []);

  const latestThrottled = useLiveStream('autoTrading:log', {
    enabled: enabled && !!walletId,
    onRawTick: recordEntry,
  });

  useEffect(() => {
    if (latestThrottled === null) return;
    setLogs(logsRef.current);
  }, [latestThrottled, setLogs]);

  const clearLogs = useCallback(() => {
    logsRef.current = [];
    setLogs([]);
  }, [setLogs]);

  return { logs, clearLogs };
};
