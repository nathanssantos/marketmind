import type { ReactElement, ReactNode } from 'react';
import { GlobalActionsContext, type GlobalActions } from './GlobalActionsContext';

interface GlobalActionsProviderProps {
  children: ReactNode;
  actions: GlobalActions;
}

export const GlobalActionsProvider = ({ children, actions }: GlobalActionsProviderProps): ReactElement => (
  <GlobalActionsContext.Provider value={actions}>
    {children}
  </GlobalActionsContext.Provider>
);
