import { executionTrails, resolveTrailingActivationPrice } from '@marketmind/utils';
import type { SymbolTrailingConfig, WalletTrailingConfig } from '@marketmind/utils';
import type { BackendExecution, TrailingStopLine } from './orderLineTypes';

export interface ResolveTrailingStopLinesParams {
  executions: BackendExecution[];
  symbolConfig: SymbolTrailingConfig | null | undefined;
  walletConfig: WalletTrailingConfig | null | undefined;
}

const beforeTrailingStarted = (symbolConfig: SymbolTrailingConfig | null | undefined): SymbolTrailingConfig | null | undefined =>
  symbolConfig ? { ...symbolConfig, manualTrailingActivatedLong: false, manualTrailingActivatedShort: false } : symbolConfig;

export const resolveTrailingStopLines = ({ executions, symbolConfig, walletConfig }: ResolveTrailingStopLinesParams): TrailingStopLine[] => {
  const linesAtALevel: TrailingStopLine[] = [];
  const linesWithoutALevel: TrailingStopLine[] = [];
  const areConfigsLoaded = symbolConfig !== undefined && walletConfig !== undefined;
  const configBeforeStart = beforeTrailingStarted(symbolConfig);

  for (const execution of executions) {
    if (execution.status !== 'open') continue;
    if (!executionTrails({ execution, symbolConfig, walletConfig })) continue;

    const entryPrice = parseFloat(execution.entryPrice);
    const activationPrice = resolveTrailingActivationPrice({
      execution: {
        setupType: execution.setupType,
        side: execution.side,
        entryPrice,
        takeProfit: execution.takeProfit ? parseFloat(execution.takeProfit) : null,
        fibonacciProjection: execution.fibonacciProjection ?? null,
      },
      symbolConfig: configBeforeStart,
      walletConfig,
    });

    const lines = activationPrice === null ? linesWithoutALevel : linesAtALevel;
    if (lines.some(line => line.side === execution.side && line.activationPrice === activationPrice)) continue;

    lines.push({ side: execution.side, entryPrice, activationPrice });
  }

  if (!areConfigsLoaded) return linesAtALevel;
  return [...linesAtALevel, ...linesWithoutALevel.filter(({ side }) => !linesAtALevel.some(line => line.side === side))];
};
