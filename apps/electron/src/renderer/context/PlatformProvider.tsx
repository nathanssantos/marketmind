import type { ReactElement, ReactNode } from 'react';
import type { PlatformAdapter } from '../adapters/types';
import { PlatformContext } from './PlatformContext';

interface PlatformProviderProps {
  adapter: PlatformAdapter;
  children: ReactNode;
}

export const PlatformProvider = ({ adapter, children }: PlatformProviderProps): ReactElement => (
  <PlatformContext.Provider value={adapter}>
    {children}
  </PlatformContext.Provider>
);
