import type { TradingSetup } from '@marketmind/types';
import { useSetupStore } from '@renderer/store';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import type { RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';

const visibleSetupsOf = (setups: TradingSetup[]): TradingSetup[] => setups.filter(({ visible }) => visible);

export const useVisibleSetupsRef = (managerRef: RefObject<CanvasManager | null>): RefObject<TradingSetup[]> => {
  const [setupsOnMount] = useState(() => visibleSetupsOf(useSetupStore.getState().detectedSetups));
  const visibleSetupsRef = useRef(setupsOnMount);

  useEffect(
    () => useSetupStore.subscribe(
      (state) => state.detectedSetups,
      (detectedSetups) => {
        perfMonitor.recordStoreWake('setupStore', 'detectedSetups');
        visibleSetupsRef.current = visibleSetupsOf(detectedSetups);
        managerRef.current?.markDirty('overlays');
      },
    ),
    [managerRef],
  );

  return visibleSetupsRef;
};
