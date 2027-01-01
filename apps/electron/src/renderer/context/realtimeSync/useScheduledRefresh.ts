import { useCallback, useEffect, useRef } from 'react';
import { trpc } from '../../utils/trpc';

const HOT_FLUSH_MS = 200;
const COLD_FLUSH_MS = 2000;

type ColdSubject = 'setupStats' | 'equityCurve';
type HotSubject = 'positions' | 'orders' | 'wallet';
export type RefreshSubject = HotSubject | ColdSubject;

export const EVERY_SUBJECT: readonly RefreshSubject[] = ['positions', 'orders', 'wallet', 'setupStats', 'equityCurve'];

const isCold = (subject: RefreshSubject): subject is ColdSubject => subject === 'setupStats' || subject === 'equityCurve';

type RefreshOf = Record<RefreshSubject, () => void>;

const useRefreshOfSubjects = (): RefreshOf => {
  const utils = trpc.useUtils();
  return {
    positions: () => {
      void utils.trading.getPositions.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.autoTrading.getExecutionHistory.invalidate();
      void utils.trading.getSymbolTrailingConfig.invalidate();
    },
    orders: () => {
      void utils.trading.getOrders.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
    },
    wallet: () => {
      void utils.wallet.list.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.analytics.getDailyPerformance.invalidate();
    },
    setupStats: () => void utils.analytics.getSetupStats.invalidate(),
    equityCurve: () => void utils.analytics.getEquityCurve.invalidate(),
  };
};

interface PendingRefresh<Subject extends RefreshSubject> {
  subjects: Set<Subject>;
  timer: ReturnType<typeof setTimeout> | null;
}

export const useScheduledRefresh = (walletId: string | undefined): ((...subjects: RefreshSubject[]) => void) => {
  const refreshOf = useRefreshOfSubjects();
  const latestRef = useRef({ walletId, refreshOf });
  const hotRef = useRef<PendingRefresh<HotSubject>>({ subjects: new Set(), timer: null });
  const coldRef = useRef<PendingRefresh<ColdSubject>>({ subjects: new Set(), timer: null });

  useEffect(() => {
    latestRef.current = { walletId, refreshOf };
  });

  const flushLater = useCallback(<Subject extends RefreshSubject>(pending: PendingRefresh<Subject>, delayMs: number): void => {
    if (pending.timer || pending.subjects.size === 0) return;
    const { walletId: walletAtSchedule, refreshOf: refreshAtSchedule } = latestRef.current;
    pending.timer = setTimeout(() => {
      const subjects = pending.subjects;
      pending.subjects = new Set();
      pending.timer = null;
      if (!walletAtSchedule) return;
      subjects.forEach((subject) => refreshAtSchedule[subject]());
    }, delayMs);
  }, []);

  return useCallback((...subjects) => {
    for (const subject of subjects) {
      if (isCold(subject)) coldRef.current.subjects.add(subject);
      else hotRef.current.subjects.add(subject);
    }
    flushLater(hotRef.current, HOT_FLUSH_MS);
    flushLater(coldRef.current, COLD_FLUSH_MS);
  }, [flushLater]);
};
