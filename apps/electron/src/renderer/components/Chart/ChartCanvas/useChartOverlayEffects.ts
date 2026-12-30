import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useOrderFlashStore } from '@renderer/store/orderFlashStore';
import { ORDER_LINE_ANIMATION } from '@shared/constants';
import type { MutableRefObject } from 'react';
import { useEffect } from 'react';
import type { BackendExecution } from '../useOrderLinesRenderer';

export interface UseChartOverlayEffectsProps {
  manager: CanvasManager | null;
  allExecutions: BackendExecution[];
  orderLoadingMapRef: MutableRefObject<Map<string, number>>;
  backendExecutions: unknown;
  exchangeOpenOrders: unknown;
  exchangeAlgoOrders: unknown;
}

export const useChartOverlayEffects = ({
  manager,
  allExecutions,
  orderLoadingMapRef,
  backendExecutions,
  exchangeOpenOrders,
  exchangeAlgoOrders,
}: UseChartOverlayEffectsProps): void => {
  useEffect(() => {
    manager?.markDirty('overlays');
  }, [allExecutions, backendExecutions, manager]);

  useEffect(() => {
    manager?.markDirty('overlays');
  }, [exchangeOpenOrders, exchangeAlgoOrders, manager]);

  useEffect(() => {
    if (orderLoadingMapRef.current.size === 0) return;
    const activeIds = new Set(allExecutions.map(e => e.id));
    const now = Date.now();
    let cleared = false;
    for (const [loadingId, startTime] of orderLoadingMapRef.current.entries()) {
      if (now - startTime > ORDER_LINE_ANIMATION.LOADING_TIMEOUT_MS || activeIds.has(loadingId) === false) {
        orderLoadingMapRef.current.delete(loadingId);
        cleared = true;
      }
    }
    if (cleared) manager?.markDirty('overlays');
  }, [allExecutions, manager, orderLoadingMapRef]);

  useEffect(() => {
    if (!manager) return;
    return useOrderFlashStore.subscribe(({ flashes }) => {
      if (flashes.size > 0) manager.markDirty('overlays');
    });
  }, [manager]);
};
