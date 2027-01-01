import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, vars: Record<string, unknown>) => [key, ...Object.values(vars)].join(' ') }),
}));

import { ClosingTradeSummary } from './ClosingTradeSummary';

const renderSummary = (side: 'LONG' | 'SHORT', currentPrice: number | null) => render(
  <ChakraProvider value={defaultSystem}>
    <ClosingTradeSummary trade={{ symbol: 'BTCUSDT', side, entryPrice: '50000' }} currentPrice={currentPrice} entriesToClose={2} />
  </ChakraProvider>,
);

describe('ClosingTradeSummary', () => {
  it.each([
    ['LONG', '+1.00%'],
    ['SHORT', '-1.00%'],
  ] as const)('shows the prices and the result of a %s', (side, result) => {
    renderSummary(side, 50500);

    expect(screen.getByText(`trading.dialogs.chartClose.description ${side} 50000.00 50500.00`)).toBeInTheDocument();
    expect(screen.getByText(result)).toBeInTheDocument();
  });

  it('leaves out the prices and the result when the current price is not known', () => {
    renderSummary('LONG', null);

    expect(screen.queryByText(/chartClose\.description/)).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.getByText('trading.dialogs.chartClose.message.allEntries 2 BTCUSDT')).toBeInTheDocument();
  });
});
