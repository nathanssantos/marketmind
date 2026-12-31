import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useGridOrderStore } from '@renderer/store/gridOrderStore';
import { useCallback, useRef } from 'react';
import { priceScaleLeftOf, timeScaleTopOf } from './chartScaleEdges';

interface UseGridInteractionProps {
  manager: CanvasManager | null;
  enabled: boolean;
  getSnappedPrice: (rawY: number) => { price: number; snapped: boolean; source?: string };
  onGridConfirm: (prices: number[], side: 'BUY' | 'SELL') => void;
}

const evenlySpacedPrices = (topPrice: number, bottomPrice: number, count: number): number[] => {
  if (count < 2) return [topPrice];
  const step = (topPrice - bottomPrice) / (count - 1);
  return Array.from({ length: count }, (_, index) => bottomPrice + step * index);
};

const drawnGridPrices = (count: number): number[] => {
  const { startPrice, endPrice } = useGridOrderStore.getState();
  if (startPrice === null || endPrice === null || startPrice === endPrice) return [];
  return evenlySpacedPrices(Math.max(startPrice, endPrice), Math.min(startPrice, endPrice), count);
};

export interface UseGridInteractionResult {
  isDrawing: () => boolean;
  handleMouseDown: (x: number, y: number) => boolean;
  handleMouseMove: (y: number) => void;
  handleMouseUp: () => void;
  cancelGrid: () => void;
  getPreviewPrices: () => number[];
}

export const useGridInteraction = ({ manager, enabled, getSnappedPrice, onGridConfirm }: UseGridInteractionProps): UseGridInteractionResult => {
  const isDrawingRef = useRef(false);

  const gridCount = useGridOrderStore((s) => s.gridCount);
  const gridSide = useGridOrderStore((s) => s.gridSide);
  const setIsDrawingGrid = useGridOrderStore((s) => s.setIsDrawingGrid);
  const setStartPrice = useGridOrderStore((s) => s.setStartPrice);
  const setEndPrice = useGridOrderStore((s) => s.setEndPrice);
  const resetDrawing = useGridOrderStore((s) => s.resetDrawing);

  const handleMouseDown = useCallback((x: number, y: number): boolean => {
    if (!enabled || !manager) return false;

    const dimensions = manager.getDimensions();
    if (!dimensions) return false;
    if (y >= timeScaleTopOf(dimensions) || x >= priceScaleLeftOf(dimensions)) return false;

    const { price } = getSnappedPrice(y);
    isDrawingRef.current = true;
    setIsDrawingGrid(true);
    setStartPrice(price);
    setEndPrice(price);
    manager.markDirty('overlays');
    return true;
  }, [enabled, manager, getSnappedPrice, setIsDrawingGrid, setStartPrice, setEndPrice]);

  const handleMouseMove = useCallback((y: number): void => {
    if (!isDrawingRef.current || !manager) return;
    setEndPrice(getSnappedPrice(y).price);
    manager.markDirty('overlays');
  }, [manager, getSnappedPrice, setEndPrice]);

  const handleMouseUp = useCallback((): void => {
    if (!isDrawingRef.current || !manager) return;

    const prices = drawnGridPrices(gridCount);
    if (prices.length > 0) onGridConfirm(prices, gridSide);

    isDrawingRef.current = false;
    resetDrawing();
  }, [manager, gridCount, gridSide, onGridConfirm, resetDrawing]);

  const cancelGrid = useCallback((): void => {
    isDrawingRef.current = false;
    resetDrawing();
    manager?.markDirty('overlays');
  }, [resetDrawing, manager]);

  const isDrawing = useCallback((): boolean => isDrawingRef.current, []);

  return {
    isDrawing,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    cancelGrid,
    getPreviewPrices: () => drawnGridPrices(gridCount),
  };
};
