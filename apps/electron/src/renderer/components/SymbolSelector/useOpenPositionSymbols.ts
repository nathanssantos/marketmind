import { useMemo } from 'react';
import { trpc } from '../../utils/trpc';

const EXECUTIONS_READ = 100;
const OPEN_STATUSES = new Set(['open', 'pending']);

export const useOpenPositionSymbols = (walletId: string | null): Set<string> => {
  const { data: tradeExecutions } = trpc.trading.getTradeExecutions.useQuery(
    { walletId: walletId ?? '', limit: EXECUTIONS_READ },
    { enabled: !!walletId }
  );

  const { data: activeExecutions } = trpc.autoTrading.getActiveExecutions.useQuery(
    { walletId: walletId ?? '' },
    { enabled: !!walletId }
  );

  return useMemo(() => {
    const executions = [...(tradeExecutions ?? []), ...(activeExecutions ?? [])];
    return new Set(executions.filter(({ status }) => OPEN_STATUSES.has(status ?? '')).map(({ symbol }) => symbol));
  }, [tradeExecutions, activeExecutions]);
};
