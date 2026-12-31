import { ORDER_LINE_ANIMATION } from '@shared/constants';
import type { RefObject } from 'react';
import { useCallback, useRef } from 'react';

export interface OrderActivity {
  markBusy: (id: string) => void;
  markSettled: (id: string) => void;
  flash: (id: string) => void;
}

export const afterFlash = (callback: () => void): void => {
  setTimeout(callback, ORDER_LINE_ANIMATION.FLASH_DURATION_MS);
};

export const useOrderActivity = (
  orderLoadingMapRef: RefObject<Map<string, number>>,
  orderFlashMapRef: RefObject<Map<string, number>>,
): OrderActivity => {
  const actionsInFlightRef = useRef(new Map<string, number>());

  const markBusy = useCallback((id: string): void => {
    actionsInFlightRef.current.set(id, (actionsInFlightRef.current.get(id) ?? 0) + 1);
    orderLoadingMapRef.current.set(id, Date.now());
  }, [orderLoadingMapRef]);

  const markSettled = useCallback((id: string): void => {
    const actionsLeft = (actionsInFlightRef.current.get(id) ?? 1) - 1;
    if (actionsLeft > 0) {
      actionsInFlightRef.current.set(id, actionsLeft);
      return;
    }
    actionsInFlightRef.current.delete(id);
    orderLoadingMapRef.current.delete(id);
  }, [orderLoadingMapRef]);

  const flash = useCallback((id: string): void => {
    orderFlashMapRef.current.set(id, performance.now());
  }, [orderFlashMapRef]);

  return { markBusy, markSettled, flash };
};
