import { entriesClosedTogether, totalQuantityOf } from '@renderer/components/Trading/entriesClosedTogether';
import { useCallback, useMemo, useState } from 'react';
import type { PositionActionsAnchor } from '../orderLineHitTest';
import type { BackendExecution } from '../orderLineTypes';

type Wallet = Parameters<typeof entriesClosedTogether>[2];

interface CurrentPosition extends Pick<BackendExecution, 'id' | 'side' | 'quantity'> {
  entriesToClose: number;
  quantityToClose: ReturnType<typeof totalQuantityOf>;
}

interface UsePositionActionsResult {
  anchor: PositionActionsAnchor | null;
  open: (anchor: PositionActionsAnchor) => void;
  close: () => void;
  currentPosition: CurrentPosition | null;
}

const POSITION_ID = /^position-(.+)-(LONG|SHORT)$/;

const positionAt = (positionId: string, executions: BackendExecution[], wallet: Wallet): CurrentPosition | null => {
  const [, symbol, side] = POSITION_ID.exec(positionId) ?? [];
  const execution = executions.find((candidate) => candidate.symbol === symbol && candidate.side === side && candidate.status === 'open');
  if (!execution) return null;
  const entries = entriesClosedTogether(executions, execution.id, wallet);
  return {
    id: execution.id,
    side: execution.side,
    quantity: execution.quantity,
    entriesToClose: entries.length,
    quantityToClose: totalQuantityOf(entries),
  };
};

export const usePositionActions = (executions: BackendExecution[], wallet: Wallet): UsePositionActionsResult => {
  const [anchor, setAnchor] = useState<PositionActionsAnchor | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  const currentPosition = useMemo(
    () => (anchor ? positionAt(anchor.positionId, executions, wallet) : null),
    [anchor, executions, wallet],
  );
  return { anchor, open: setAnchor, close, currentPosition };
};
