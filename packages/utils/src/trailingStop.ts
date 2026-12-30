import type { FibonacciProjectionData, PositionSide } from '@marketmind/types';
import { TRAILING_STOP_CONFIG } from '@marketmind/types';

export type TrailingActivationMode = 'auto' | 'manual';

export interface TrailingExecutionOrigin {
  setupType: string | null;
}

export interface TrailingExecution extends TrailingExecutionOrigin {
  side: PositionSide;
  entryPrice: number;
  takeProfit: number | null;
  fibonacciProjection: FibonacciProjectionData | null;
}

export interface SymbolTrailingSwitch {
  useIndividualConfig: boolean;
  trailingStopEnabled: boolean | null;
}

export interface SymbolTrailingConfig extends SymbolTrailingSwitch {
  trailingActivationPercentLong: string | null;
  trailingActivationPercentShort: string | null;
  trailingActivationModeLong: TrailingActivationMode | null;
  trailingActivationModeShort: TrailingActivationMode | null;
  trailingActivationPriceLong: string | null;
  trailingActivationPriceShort: string | null;
  manualTrailingActivatedLong: boolean | null;
  manualTrailingActivatedShort: boolean | null;
}

export interface WalletTrailingSwitch {
  trailingStopEnabled: boolean;
}

export interface WalletTrailingConfig extends WalletTrailingSwitch {
  trailingActivationPercentLong: string | null;
  trailingActivationPercentShort: string | null;
  trailingActivationModeLong: TrailingActivationMode | null;
  trailingActivationModeShort: TrailingActivationMode | null;
}

export type TrailingActivation =
  | { kind: 'never' }
  | { kind: 'always' }
  | { kind: 'atPrice'; price: number };

export interface ExecutionTrailsParams {
  execution: TrailingExecutionOrigin;
  symbolConfig: SymbolTrailingSwitch | null | undefined;
  walletConfig: WalletTrailingSwitch | null | undefined;
}

export interface TrailingSideConfigParams {
  side: PositionSide;
  symbolConfig: SymbolTrailingConfig | null | undefined;
  walletConfig: WalletTrailingConfig | null | undefined;
}

export interface AutomaticTrailingActivationParams {
  side: PositionSide;
  entryPrice: number;
  takeProfit: number | null | undefined;
  fibonacciProjection: FibonacciProjectionData | null | undefined;
  activationLevel: number | undefined;
}

export interface ManualTrailingActivationParams {
  side: PositionSide;
  entryPrice: number;
  symbolConfig: SymbolTrailingConfig | null | undefined;
}

export interface TrailingActivationParams {
  execution: TrailingExecution;
  symbolConfig: SymbolTrailingConfig | null | undefined;
  walletConfig: WalletTrailingConfig | null | undefined;
}

const NEVER_ACTIVATES: TrailingActivation = { kind: 'never' };
const ALWAYS_ACTIVE: TrailingActivation = { kind: 'always' };
const FIBONACCI_LEVEL_TOLERANCE = 0.001;

export const isOpenedByHand = (execution: TrailingExecutionOrigin): boolean => !execution.setupType;

export const executionTrails = ({ execution, symbolConfig, walletConfig }: ExecutionTrailsParams): boolean => {
  const symbolUsesOwnConfig = symbolConfig?.useIndividualConfig === true;
  if (isOpenedByHand(execution)) return symbolUsesOwnConfig && symbolConfig.trailingStopEnabled === true;
  if (symbolUsesOwnConfig && symbolConfig.trailingStopEnabled !== null) return symbolConfig.trailingStopEnabled;
  return walletConfig?.trailingStopEnabled !== false;
};

export const calculateFibonacciPriceAtLevel = (
  fibonacciProjection: FibonacciProjectionData | null | undefined,
  level: number,
  isLong: boolean
): number | null => {
  if (!fibonacciProjection?.swingLow || !fibonacciProjection?.swingHigh) return null;

  const swingLow = fibonacciProjection.swingLow.price;
  const swingHigh = fibonacciProjection.swingHigh.price;
  const range = Math.abs(swingHigh - swingLow);

  if (range === 0) return null;

  if (isLong) {
    return level <= 1
      ? swingLow + range * level
      : swingHigh + range * (level - 1);
  }
  return level <= 1
    ? swingHigh - range * level
    : swingLow - range * (level - 1);
};

export const interpolateActivationPrice = (
  fibonacciProjection: FibonacciProjectionData | null | undefined,
  activationLevel: number,
  isLong: boolean
): number | null => {
  if (!fibonacciProjection?.levels?.length) return null;

  const sorted = [...fibonacciProjection.levels].sort((a, b) => a.level - b.level);

  const exactMatch = sorted.find(l => Math.abs(l.level - activationLevel) < FIBONACCI_LEVEL_TOLERANCE);
  if (exactMatch) return exactMatch.price;

  let lower = sorted[0]!;
  let upper = sorted[sorted.length - 1]!;

  if (activationLevel <= lower.level) return lower.price;
  if (activationLevel >= upper.level) return upper.price;

  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i]!.level <= activationLevel && sorted[i + 1]!.level >= activationLevel) {
      lower = sorted[i]!;
      upper = sorted[i + 1]!;
      break;
    }
  }

  const levelRange = upper.level - lower.level;
  if (levelRange === 0) return lower.price;

  const t = (activationLevel - lower.level) / levelRange;
  const interpolatedPrice = lower.price + t * (upper.price - lower.price);

  if (isLong) return interpolatedPrice;
  return interpolatedPrice;
};

export const resolveTrailingActivationMode = ({ side, symbolConfig, walletConfig }: TrailingSideConfigParams): TrailingActivationMode => {
  const isLong = side === 'LONG';
  const symbolMode = isLong ? symbolConfig?.trailingActivationModeLong : symbolConfig?.trailingActivationModeShort;
  if (symbolConfig?.useIndividualConfig === true && symbolMode) return symbolMode;
  const walletMode = isLong ? walletConfig?.trailingActivationModeLong : walletConfig?.trailingActivationModeShort;
  return walletMode ?? 'auto';
};

export const resolveConfiguredTrailingActivationLevel = ({ side, symbolConfig, walletConfig }: TrailingSideConfigParams): number | undefined => {
  const isLong = side === 'LONG';
  const symbolLevel = isLong ? symbolConfig?.trailingActivationPercentLong : symbolConfig?.trailingActivationPercentShort;
  if (symbolConfig?.useIndividualConfig === true && symbolLevel !== null && symbolLevel !== undefined) return parseFloat(symbolLevel);
  const walletLevel = isLong ? walletConfig?.trailingActivationPercentLong : walletConfig?.trailingActivationPercentShort;
  return walletLevel ? parseFloat(walletLevel) : undefined;
};

export const resolveAutomaticTrailingActivation = ({
  side,
  entryPrice,
  takeProfit,
  fibonacciProjection,
  activationLevel,
}: AutomaticTrailingActivationParams): TrailingActivation => {
  const isLong = side === 'LONG';
  const level = activationLevel
    ?? (isLong ? TRAILING_STOP_CONFIG.TP_PROGRESS_THRESHOLD_LONG : TRAILING_STOP_CONFIG.TP_PROGRESS_THRESHOLD_SHORT);

  const fibonacciPrice = fibonacciProjection?.levels?.length
    ? calculateFibonacciPriceAtLevel(fibonacciProjection, level, isLong) ?? interpolateActivationPrice(fibonacciProjection, level, isLong)
    : null;
  if (fibonacciPrice !== null) return { kind: 'atPrice', price: fibonacciPrice };

  if (!takeProfit) return NEVER_ACTIVATES;
  if (!(level > 0)) return ALWAYS_ACTIVE;

  const distanceToTakeProfit = Math.abs(takeProfit - entryPrice);
  if (distanceToTakeProfit === 0) return NEVER_ACTIVATES;

  return {
    kind: 'atPrice',
    price: isLong ? entryPrice + distanceToTakeProfit * level : entryPrice - distanceToTakeProfit * level,
  };
};

export const resolveManualTrailingActivation = ({ side, entryPrice, symbolConfig }: ManualTrailingActivationParams): TrailingActivation => {
  const isLong = side === 'LONG';
  const activatedByHand = isLong ? symbolConfig?.manualTrailingActivatedLong : symbolConfig?.manualTrailingActivatedShort;
  if (activatedByHand) return ALWAYS_ACTIVE;

  const storedPrice = isLong ? symbolConfig?.trailingActivationPriceLong : symbolConfig?.trailingActivationPriceShort;
  if (storedPrice) return { kind: 'atPrice', price: parseFloat(storedPrice) };

  const storedRatio = isLong ? symbolConfig?.trailingActivationPercentLong : symbolConfig?.trailingActivationPercentShort;
  const ratio = storedRatio ? parseFloat(storedRatio) : null;
  if (!ratio || ratio <= 0) return NEVER_ACTIVATES;

  return { kind: 'atPrice', price: entryPrice * ratio };
};

export const resolveTrailingActivation = ({ execution, symbolConfig, walletConfig }: TrailingActivationParams): TrailingActivation => {
  if (!executionTrails({ execution, symbolConfig, walletConfig })) return NEVER_ACTIVATES;

  const { side, entryPrice, takeProfit, fibonacciProjection } = execution;
  if (resolveTrailingActivationMode({ side, symbolConfig, walletConfig }) === 'manual') {
    return resolveManualTrailingActivation({ side, entryPrice, symbolConfig });
  }

  return resolveAutomaticTrailingActivation({
    side,
    entryPrice,
    takeProfit,
    fibonacciProjection,
    activationLevel: resolveConfiguredTrailingActivationLevel({ side, symbolConfig, walletConfig }),
  });
};

export const resolveTrailingActivationPrice = (params: TrailingActivationParams): number | null => {
  const activation = resolveTrailingActivation(params);
  return activation.kind === 'atPrice' && Number.isFinite(activation.price) ? activation.price : null;
};
