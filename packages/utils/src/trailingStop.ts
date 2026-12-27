export interface TrailingExecutionOrigin {
  setupType: string | null;
}

export interface SymbolTrailingSwitch {
  useIndividualConfig: boolean;
  trailingStopEnabled: boolean | null;
}

export interface WalletTrailingSwitch {
  trailingStopEnabled: boolean;
}

export interface ExecutionTrailsParams {
  execution: TrailingExecutionOrigin;
  symbolConfig: SymbolTrailingSwitch | null | undefined;
  walletConfig: WalletTrailingSwitch | null | undefined;
}

export const isOpenedByHand = (execution: TrailingExecutionOrigin): boolean => !execution.setupType;

export const executionTrails = ({ execution, symbolConfig, walletConfig }: ExecutionTrailsParams): boolean => {
  const symbolUsesOwnConfig = symbolConfig?.useIndividualConfig === true;
  if (isOpenedByHand(execution)) return symbolUsesOwnConfig && symbolConfig.trailingStopEnabled === true;
  if (symbolUsesOwnConfig && symbolConfig.trailingStopEnabled !== null) return symbolConfig.trailingStopEnabled;
  return walletConfig?.trailingStopEnabled !== false;
};
