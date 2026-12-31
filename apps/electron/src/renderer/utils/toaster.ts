import type { MarketType } from '@marketmind/types';
import { createToaster } from '@chakra-ui/react';

export const TOAST_EDGE_OFFSET_PX = 16;

export const toaster = createToaster({
  placement: 'bottom-end',
  pauseOnPageIdle: true,
  max: 24,
  overlap: true,
  gap: 16,
  offsets: {
    top: '80px',
    right: `${TOAST_EDGE_OFFSET_PX}px`,
    bottom: `${TOAST_EDGE_OFFSET_PX}px`,
    left: `${TOAST_EDGE_OFFSET_PX}px`,
  },
});

type NavigateToSymbolFn = (symbol: string, marketType?: MarketType) => void;

let navigateToSymbolFn: NavigateToSymbolFn | null = null;

export const setToasterNavigateToSymbol = (fn: NavigateToSymbolFn | null): void => {
  navigateToSymbolFn = fn;
};

export const getToasterNavigateToSymbol = (): NavigateToSymbolFn | null => navigateToSymbolFn;
