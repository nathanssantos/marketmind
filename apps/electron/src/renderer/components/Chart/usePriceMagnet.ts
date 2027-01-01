import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { BackendExecution } from './orderLineTypes';
import { useCallback, useMemo } from 'react';

interface AdhesionPoint {
  price: number;
  source: 'round-number' | 'order-entry' | 'stop-loss' | 'take-profit';
}

interface UsePriceMagnetProps {
  manager: CanvasManager | null;
  enabled: boolean;
  snapDistancePx: number;
  executions: BackendExecution[];
  tickSize?: number;
}

interface SnapResult {
  price: number;
  snapped: boolean;
  source?: AdhesionPoint['source'];
}

const ROUND_NUMBER_STEPS = [
  { fromPrice: 10_000, step: 100 },
  { fromPrice: 1000, step: 50 },
  { fromPrice: 100, step: 10 },
  { fromPrice: 10, step: 1 },
  { fromPrice: 1, step: 0.1 },
  { fromPrice: 0.1, step: 0.01 },
  { fromPrice: 0.01, step: 0.001 },
];
const SMALLEST_ROUND_NUMBER_STEP = 0.0001;

const getRoundNumberStep = (price: number): number =>
  ROUND_NUMBER_STEPS.find(({ fromPrice }) => price >= fromPrice)?.step ?? SMALLEST_ROUND_NUMBER_STEP;

const roundNumbersAround = (price: number, step: number): AdhesionPoint[] => {
  const nearest = Math.round(price / step) * step;
  return [nearest, nearest + step, nearest - step].map((roundNumber) => ({ price: roundNumber, source: 'round-number' }));
};

const executionPoints = ({ entryPrice, stopLoss, takeProfit }: BackendExecution): AdhesionPoint[] => {
  const points: AdhesionPoint[] = [{ price: parseFloat(entryPrice), source: 'order-entry' }];
  if (stopLoss) points.push({ price: parseFloat(stopLoss), source: 'stop-loss' });
  if (takeProfit) points.push({ price: parseFloat(takeProfit), source: 'take-profit' });
  return points;
};

export const usePriceMagnet = ({ manager, enabled, snapDistancePx, executions, tickSize }: UsePriceMagnetProps): { getSnappedPrice: (rawY: number) => SnapResult } => {
  const adhesionPoints = useMemo(
    () => executions.filter(({ status }) => status === 'open' || status === 'pending').flatMap(executionPoints),
    [executions],
  );

  const getSnappedPrice = useCallback((rawY: number): SnapResult => {
    if (!manager) return { price: 0, snapped: false };
    const rawPrice = manager.yToPrice(rawY);
    if (!enabled) return { price: rawPrice, snapped: false };

    const step = tickSize && tickSize > 0 ? tickSize : getRoundNumberStep(rawPrice);
    let closestPoint: AdhesionPoint | null = null;
    let closestDistancePx = Infinity;

    for (const point of [...adhesionPoints, ...roundNumbersAround(rawPrice, step)]) {
      const distancePx = Math.abs(manager.priceToY(point.price) - rawY);
      if (distancePx >= closestDistancePx) continue;
      closestDistancePx = distancePx;
      closestPoint = point;
    }

    if (!closestPoint || closestDistancePx > snapDistancePx) return { price: rawPrice, snapped: false };
    return { price: closestPoint.price, snapped: true, source: closestPoint.source };
  }, [manager, enabled, snapDistancePx, adhesionPoints, tickSize]);

  return { getSnappedPrice };
};
