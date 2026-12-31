import type { PositionClosedPayload } from '@marketmind/types';
import { useSocketEvent } from '@renderer/hooks/socket';
import type { RefObject } from 'react';
import type { BackendExecution } from '../orderLineTypes';
import type { KeptRows } from './useKeptRows';

const CLOSED_POSITION_LINGER_MS = 800;
const FLASHING_FIELDS = ['stopLoss', 'takeProfit', 'entryPrice', 'status'] as const;

interface UseOrderFlashesFromSocketProps extends Pick<KeptRows, 'keepClosingRow' | 'releaseClosingRow'> {
  isEnabled: boolean;
  executions: BackendExecution[];
  orderFlashMapRef: RefObject<Map<string, number>>;
}

type ExecutionUpdate = Partial<BackendExecution> & { id: string };

const isExecutionUpdate = (payload: unknown): payload is ExecutionUpdate =>
  typeof payload === 'object' && payload !== null && 'id' in payload && typeof payload.id === 'string';

export const useOrderFlashesFromSocket = ({
  isEnabled,
  executions,
  orderFlashMapRef,
  keepClosingRow,
  releaseClosingRow,
}: UseOrderFlashesFromSocketProps): void => {
  const flash = (id: string): void => {
    orderFlashMapRef.current.set(id, performance.now());
  };

  useSocketEvent('position:closed', ({ positionId }: PositionClosedPayload) => {
    const execution = executions.find(({ id }) => id === positionId);
    if (!execution) return;
    keepClosingRow(execution);
    flash(execution.id);
    setTimeout(() => releaseClosingRow(execution.id), CLOSED_POSITION_LINGER_MS);
  }, isEnabled);

  useSocketEvent('position:update', (payload) => {
    if (!isExecutionUpdate(payload)) return;
    const isShown = executions.some(({ id }) => id === payload.id);
    if (isShown && FLASHING_FIELDS.some((field) => payload[field] !== undefined)) flash(payload.id);
  }, isEnabled);
};
