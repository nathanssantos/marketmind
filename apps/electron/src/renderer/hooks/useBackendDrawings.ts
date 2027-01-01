import type { Drawing, DrawingType } from '@marketmind/chart-studies';
import { deserializeDrawingData } from '@marketmind/chart-studies';
import type { Kline } from '@marketmind/types';
import { drawingSyncManager } from '@renderer/services/drawingSyncManager';
import { trpc } from '@renderer/services/trpc';
import { compositeKey, useDrawingStore } from '@renderer/store/drawingStore';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

export const useBackendDrawings = (symbol: string, interval: string, klines: Kline[]): { isLoading: boolean } => {
  const { data: backendDrawings, isLoading } = useQuery({
    queryKey: ['drawings', symbol, interval],
    queryFn: () => trpc.drawing.listBySymbol.query({ symbol, interval }),
    enabled: !!symbol && !!interval,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (!backendDrawings || !symbol || !interval || klines.length === 0) return;
    const store = useDrawingStore.getState();
    if (store.isHydrated(symbol, interval)) return;

    store.markHydrated(symbol, interval);
    const syncKey = compositeKey(symbol, interval);
    drawingSyncManager.setSuppressSync(syncKey, true);

    const backendIds = new Map<string, number>();
    const drawings: Drawing[] = [];

    for (const { id, type, data, visible, locked, zIndex, createdAt, updatedAt } of backendDrawings) {
      const drawing = deserializeDrawingData(type as DrawingType, data, {
        id: `backend-${id}`,
        symbol,
        interval,
        visible,
        locked,
        zIndex,
        createdAt: new Date(createdAt).getTime(),
        updatedAt: new Date(updatedAt).getTime(),
      }, klines);
      if (!drawing) continue;
      backendIds.set(drawing.id, id);
      drawings.push(drawing);
    }

    store.setBackendIdMap(symbol, interval, backendIds);
    store.setDrawingsForSymbol(symbol, interval, drawings);
    drawingSyncManager.setSuppressSync(syncKey, false);
  }, [backendDrawings, symbol, interval, klines]);

  useEffect(() => {
    if (!symbol || !interval) return;
    const syncKey = compositeKey(symbol, interval);
    drawingSyncManager.registerSymbol(syncKey);
    return () => drawingSyncManager.unregisterSymbol(syncKey);
  }, [symbol, interval]);

  return { isLoading };
};
