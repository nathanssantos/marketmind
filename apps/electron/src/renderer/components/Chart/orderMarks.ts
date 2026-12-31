import { useOrderFlashStore } from '@renderer/store/orderFlashStore';
import { ORDER_LINE_ANIMATION, ORDER_LINE_LAYOUT } from '@shared/constants';

export const isLoadingSince = (startedAt: number | undefined): boolean =>
  startedAt !== undefined && Date.now() - startedAt < ORDER_LINE_ANIMATION.LOADING_TIMEOUT_MS;

export const orderFlashAlpha = (orderId: string, now: number, chartFlashes: Map<string, number> | undefined): number => {
  const { flashes: sharedFlashes, clearFlash } = useOrderFlashStore.getState();
  const sharedFlashTime = sharedFlashes.get(orderId);
  const flashTime = Math.max(chartFlashes?.get(orderId) ?? 0, sharedFlashTime ?? 0);
  if (!flashTime) return 0;

  const elapsed = now - flashTime;
  if (elapsed < ORDER_LINE_ANIMATION.FLASH_DURATION_MS) {
    return (1 - elapsed / ORDER_LINE_ANIMATION.FLASH_DURATION_MS) * ORDER_LINE_LAYOUT.FLASH_MAX_ALPHA;
  }
  chartFlashes?.delete(orderId);
  if (sharedFlashTime) clearFlash(orderId);
  return 0;
};
