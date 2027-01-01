import { createContext, useContext } from 'react';
import type { MarketType } from '@marketmind/types';
import type { SettingsTab } from '../components/Settings/constants';

export interface GlobalActions {
  openSettings: (tab?: SettingsTab) => void;
  navigateToSymbol: (symbol: string, marketType?: MarketType) => void;
}

export const GlobalActionsContext = createContext<GlobalActions | null>(null);

export const useGlobalActions = (): GlobalActions | null => useContext(GlobalActionsContext);
