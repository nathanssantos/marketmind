import { createContext, useContext } from 'react';
import type { PlatformAdapter } from '../adapters/types';

export const PlatformContext = createContext<PlatformAdapter | null>(null);

export const usePlatform = (): PlatformAdapter => {
  const context = useContext(PlatformContext);
  if (!context) {
    throw new Error('usePlatform must be used within a PlatformProvider');
  }
  return context;
};
