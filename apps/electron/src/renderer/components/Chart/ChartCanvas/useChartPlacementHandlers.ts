import type { Order } from '@marketmind/types';
import type { OptimisticOverride } from '@renderer/context/OptimisticOrderOverridesContext';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExitButton } from '../orderLineHitTest';
import type { BackendExecution, ExitType } from '../orderLineTypes';
import { trailingActivationAt, type TrailingActivationUpdate } from './trailingStopPlacement';
import type { CursorManager } from './useCursorManager';

type CanvasMouseEvent = React.MouseEvent<HTMLCanvasElement>;

interface UpdateTsConfigInput extends TrailingActivationUpdate {
  walletId: string;
  symbol: string;
}

export interface UseChartPlacementHandlersProps {
  manager: CanvasManager | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  allExecutions: BackendExecution[];
  backendWalletId: string | undefined;
  symbol?: string;
  slTpPlacement: {
    active: boolean;
    type: ExitType | null;
    executionId: string | null;
    activate: (type: ExitType, executionId: string) => void;
    deactivate: () => void;
    updatePreviewPrice: (price: number) => void;
  };
  tsPlacementActive: boolean;
  tsPlacementDeactivate: () => void;
  tsPlacementSetPreview: (price: number | null) => void;
  cursorManager: CursorManager;
  getSlTpButtonAtPosition: (x: number, y: number) => ExitButton | null;
  applyOptimistic: (id: string, patches: OptimisticOverride['patches'], previousValues: OptimisticOverride['previousValues']) => void;
  orderLoadingMapRef: RefObject<Map<string, number>>;
  handleUpdateOrder: (id: string, updates: Partial<Order>) => void;
  updateTsConfig: { mutate: (input: UpdateTsConfigInput) => void };
  warning: (title: string, description?: string) => void;
  handleCanvasMouseMove: (event: CanvasMouseEvent) => void;
  handleCanvasMouseDown: (event: CanvasMouseEvent) => void;
}

export interface UseChartPlacementHandlersResult {
  handleCanvasMouseMoveWrapped: (event: CanvasMouseEvent) => void;
  handleCanvasMouseDownWrapped: (event: CanvasMouseEvent) => void;
}

export const useChartPlacementHandlers = ({
  manager,
  canvasRef,
  allExecutions,
  backendWalletId,
  symbol,
  slTpPlacement,
  tsPlacementActive,
  tsPlacementDeactivate,
  tsPlacementSetPreview,
  cursorManager,
  getSlTpButtonAtPosition,
  applyOptimistic,
  orderLoadingMapRef,
  handleUpdateOrder,
  updateTsConfig,
  warning,
  handleCanvasMouseMove,
  handleCanvasMouseDown,
}: UseChartPlacementHandlersProps): UseChartPlacementHandlersResult => {
  const { t } = useTranslation();
  const isPlacing = slTpPlacement.active || tsPlacementActive;

  const previewPlacement = useCallback((cursorY: number, previewManager: CanvasManager): void => {
    const price = previewManager.yToPrice(cursorY);
    if (slTpPlacement.active) slTpPlacement.updatePreviewPrice(price);
    if (tsPlacementActive) tsPlacementSetPreview(price);
    previewManager.markDirty('overlays');
    cursorManager.setCursor('crosshair');
  }, [slTpPlacement, tsPlacementActive, tsPlacementSetPreview, cursorManager]);

  const handleCanvasMouseMoveWrapped = useCallback((event: CanvasMouseEvent) => {
    if (isPlacing && manager && canvasRef.current) {
      previewPlacement(event.clientY - canvasRef.current.getBoundingClientRect().top, manager);
    }

    handleCanvasMouseMove(event);

    if (isPlacing || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (getSlTpButtonAtPosition(event.clientX - rect.left, event.clientY - rect.top)) cursorManager.setCursor('pointer');
  }, [handleCanvasMouseMove, isPlacing, previewPlacement, manager, cursorManager, getSlTpButtonAtPosition, canvasRef]);

  const placeExit = useCallback((executionId: string, exitType: ExitType, price: number): void => {
    slTpPlacement.deactivate();
    const execution = allExecutions.find(({ id }) => id === executionId);
    applyOptimistic(executionId, { [exitType]: price.toString() }, { [exitType]: execution?.[exitType] });
    orderLoadingMapRef.current.set(executionId, Date.now());
    handleUpdateOrder(executionId, { [exitType]: price });
  }, [slTpPlacement, allExecutions, applyOptimistic, orderLoadingMapRef, handleUpdateOrder]);

  const placeTrailingStop = useCallback((price: number): void => {
    tsPlacementDeactivate();
    const openExecutions = allExecutions.filter(({ status }) => status === 'open');
    if (openExecutions.length === 0) {
      warning(t('positionTrailingStop.noPositionForPlacement'));
      return;
    }
    if (backendWalletId && symbol) {
      updateTsConfig.mutate({ walletId: backendWalletId, symbol, ...trailingActivationAt(price, openExecutions) });
    }
  }, [tsPlacementDeactivate, allExecutions, warning, t, backendWalletId, symbol, updateTsConfig]);

  const handleCanvasMouseDownWrapped = useCallback((event: CanvasMouseEvent) => {
    if (!manager || !canvasRef.current) {
      handleCanvasMouseDown(event);
      return;
    }

    const rect = canvasRef.current.getBoundingClientRect();
    const cursorY = event.clientY - rect.top;

    const slTpButton = getSlTpButtonAtPosition(event.clientX - rect.left, cursorY);
    if (slTpButton) slTpPlacement.activate(slTpButton.type, slTpButton.executionId);
    else if (slTpPlacement.active && slTpPlacement.executionId) placeExit(slTpPlacement.executionId, slTpPlacement.type ?? 'takeProfit', manager.yToPrice(cursorY));
    else if (tsPlacementActive) placeTrailingStop(manager.yToPrice(cursorY));
    else {
      handleCanvasMouseDown(event);
      return;
    }
    event.preventDefault();
  }, [handleCanvasMouseDown, manager, canvasRef, getSlTpButtonAtPosition, slTpPlacement, tsPlacementActive, placeExit, placeTrailingStop]);

  return { handleCanvasMouseMoveWrapped, handleCanvasMouseDownWrapped };
};
