import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { StrategySignal } from '@marketmind/trading-core';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@renderer/hooks/useStrategyName', () => ({ useStrategyName: () => (strategyId: string) => strategyId }));

import { StrategySignalPopover } from './StrategySignalPopover';

const closedTrade: StrategySignal = {
  id: 's:LONG:0',
  strategyId: 'three-candle-momentum',
  direction: 'LONG',
  signalTime: 0,
  entryTime: 1,
  entryPrice: 50_000,
  stopLoss: 49_000,
  takeProfit: 52_000,
  exitTime: 2,
  exitPrice: 52_000,
  exitReason: 'target',
  resultR: 2,
};

const show = (signal: StrategySignal, onClose = vi.fn()) => {
  render(
    <ChakraProvider value={defaultSystem}>
      <StrategySignalPopover anchor={{ x: 10, y: 10 }} signal={signal} onClose={onClose} />
    </ChakraProvider>,
  );
  return onClose;
};

describe('StrategySignalPopover', () => {
  it('shows how a closed trade ended', () => {
    show(closedTrade);
    expect(screen.getByText('chart.strategies.signal.exit.target')).toBeInTheDocument();
    expect(screen.getByText('+2.00R')).toBeInTheDocument();
  });

  it('shows an open trade without exit or target', () => {
    show({ ...closedTrade, takeProfit: null, exitTime: null, exitPrice: null, exitReason: null, resultR: null });
    expect(screen.getByText('chart.strategies.signal.open')).toBeInTheDocument();
    expect(screen.queryByText('chart.strategies.signal.target')).not.toBeInTheDocument();
    expect(screen.queryByText(/signal\.exit/)).not.toBeInTheDocument();
  });

  it('closes on Escape and on a press outside', () => {
    const onClose = show(closedTrade);
    fireEvent.mouseDown(screen.getByTestId('strategy-signal-popover'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
