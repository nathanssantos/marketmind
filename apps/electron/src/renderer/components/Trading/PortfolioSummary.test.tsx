import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PortfolioSummary } from './PortfolioSummary';

describe('PortfolioSummary', () => {
  it('compares the open result with the balance of today', () => {
    render(
      <ChakraProvider value={defaultSystem}>
        <PortfolioSummary
          positionsCount={1}
          totalPnL={-3}
          totalExposure={1000}
          totalMargin={250}
          totalFees={1}
          totalFunding={0}
          hasLeverage
          walletBalance={400}
          currency="USDT"
          stopProtectedPnl={{ total: 0, positionsWithStops: 0 }}
          tpProjectedProfit={{ total: 0, positionsWithTp: 0 }}
        />
      </ChakraProvider>,
    );

    expect(screen.getByText('-1.00%')).toBeDefined();
  });
});
