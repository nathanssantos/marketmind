import { createContext, useContext } from 'react';
import type { MarketType } from '@marketmind/types';
import type { SettingsTab } from '../components/Settings/constants';

export interface GlobalActions {
  openSettings: (tab?: SettingsTab) => void;
  openSymbolSelector: () => void;
  navigateToSymbol: (symbol: string, marketType?: MarketType) => void;
}

export const GlobalActionsContext = createContext<GlobalActions | null>(null);

export const useGlobalActions = (): GlobalActions => {
  const context = useContext(GlobalActionsContext);
  if (!context) {
    throw new Error('useGlobalActions must be used within GlobalActionsProvider');
  }
  return context;
};

export const useGlobalActionsOptional = (): GlobalActions | null => useContext(GlobalActionsContext);
