import { resolveTrailingActivationPrice } from '@marketmind/utils';
import type { SymbolTrailingConfig, WalletTrailingConfig } from '@marketmind/utils';
import type { BackendExecution, TrailingStopLine } from './orderLineTypes';

export interface ResolveTrailingStopLinesParams {
  executions: BackendExecution[];
  symbolConfig: SymbolTrailingConfig | null | undefined;
  walletConfig: WalletTrailingConfig | null | undefined;
}

export const resolveTrailingStopLines = ({ executions, symbolConfig, walletConfig }: ResolveTrailingStopLinesParams): TrailingStopLine[] => {
  const lines: TrailingStopLine[] = [];

  for (const execution of executions) {
    if (execution.status !== 'open') continue;

    const entryPrice = parseFloat(execution.entryPrice);
    const activationPrice = resolveTrailingActivationPrice({
      execution: {
        setupType: execution.setupType,
        side: execution.side,
        entryPrice,
        takeProfit: execution.takeProfit ? parseFloat(execution.takeProfit) : null,
        fibonacciProjection: execution.fibonacciProjection ?? null,
      },
      symbolConfig,
      walletConfig,
    });
    if (activationPrice === null) continue;

    const isAlreadyDrawn = lines.some(line => line.side === execution.side && line.activationPrice === activationPrice);
    if (isAlreadyDrawn) continue;

    lines.push({ side: execution.side, entryPrice, activationPrice });
  }

  return lines;
};
