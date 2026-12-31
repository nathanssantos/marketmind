import type { PositionClosedPayload } from '@marketmind/types';
import { useSocketEvent } from '@renderer/hooks/socket';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { BackendExecution } from '../orderLineTypes';

const CLOSED_POSITION_LINGER_MS = 800;
const FLASHING_FIELDS = ['stopLoss', 'takeProfit', 'entryPrice', 'status'] as const;

interface UseOrderFlashesFromSocketProps {
  isEnabled: boolean;
  executions: BackendExecution[];
  orderFlashMapRef: RefObject<Map<string, number>>;
  closingSnapshotsRef: RefObject<Map<string, BackendExecution>>;
  setClosingVersion: Dispatch<SetStateAction<number>>;
}

type ExecutionUpdate = Partial<BackendExecution> & { id: string };

const isExecutionUpdate = (payload: unknown): payload is ExecutionUpdate =>
  typeof payload === 'object' && payload !== null && 'id' in payload && typeof payload.id === 'string';

export const useOrderFlashesFromSocket = ({
  isEnabled,
  executions,
  orderFlashMapRef,
  closingSnapshotsRef,
  setClosingVersion,
}: UseOrderFlashesFromSocketProps): void => {
  const flash = (id: string): void => {
    orderFlashMapRef.current.set(id, performance.now());
  };

  useSocketEvent('position:closed', ({ positionId }: PositionClosedPayload) => {
    const execution = executions.find(({ id }) => id === positionId);
    if (!execution) return;
    closingSnapshotsRef.current.set(execution.id, execution);
    flash(execution.id);
    setClosingVersion((version) => version + 1);
    setTimeout(() => {
      closingSnapshotsRef.current.delete(execution.id);
      setClosingVersion((version) => version + 1);
    }, CLOSED_POSITION_LINGER_MS);
  }, isEnabled);

  useSocketEvent('position:update', (payload) => {
    if (!isExecutionUpdate(payload)) return;
    const isShown = executions.some(({ id }) => id === payload.id);
    if (isShown && FLASHING_FIELDS.some((field) => payload[field] !== undefined)) flash(payload.id);
  }, isEnabled);

  useSocketEvent('order:update', (payload) => {
    if (!isExecutionUpdate(payload)) return;
    const execution = executions.find(({ id }) => id === payload.id);
    if (execution?.status !== 'pending') return;
    if (payload.entryPrice !== undefined && payload.entryPrice !== execution.entryPrice) flash(payload.id);
  }, isEnabled);
};
