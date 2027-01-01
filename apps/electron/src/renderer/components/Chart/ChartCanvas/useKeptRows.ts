import { useCallback, useState } from 'react';
import type { BackendExecution } from '../orderLineTypes';

export interface KeptRows {
  closingRows: ReadonlyMap<string, BackendExecution>;
  keepClosingRow: (row: BackendExecution) => void;
  releaseClosingRow: (id: string) => void;
  cancellingIds: ReadonlySet<string>;
  keepCancellingRow: (id: string) => void;
  releaseCancellingRow: (id: string) => void;
}

export const useKeptRows = (): KeptRows => {
  const [closingRows, setClosingRows] = useState<ReadonlyMap<string, BackendExecution>>(new Map());
  const [cancellingIds, setCancellingIds] = useState<ReadonlySet<string>>(new Set());

  const keepClosingRow = useCallback((row: BackendExecution): void => {
    setClosingRows((current) => new Map(current).set(row.id, row));
  }, []);

  const releaseClosingRow = useCallback((id: string): void => {
    setClosingRows((current) => new Map([...current].filter(([keptId]) => keptId !== id)));
  }, []);

  const keepCancellingRow = useCallback((id: string): void => {
    setCancellingIds((current) => new Set(current).add(id));
  }, []);

  const releaseCancellingRow = useCallback((id: string): void => {
    setCancellingIds((current) => new Set([...current].filter((keptId) => keptId !== id)));
  }, []);

  return { closingRows, keepClosingRow, releaseClosingRow, cancellingIds, keepCancellingRow, releaseCancellingRow };
};
