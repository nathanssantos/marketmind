import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FiltersSection } from './FiltersSection';

const FILTERS = 'settings.algorithmicAutoTrading.filters';

describe('FiltersSection', () => {
  it('offers only filters the watcher uses, without the fair value gap one', () => {
    render(
      <ChakraProvider value={defaultSystem}>
        <FiltersSection
          config={undefined}
          onFilterToggle={vi.fn()}
          isPending={false}
          confluenceMinScore={60}
          onConfluenceMinScoreChange={vi.fn()}
        />
      </ChakraProvider>,
    );

    expect(screen.getByText(`${FILTERS}.supertrend.title`)).toBeInTheDocument();
    expect(screen.queryByText(`${FILTERS}.fvg.title`)).not.toBeInTheDocument();
    expect(screen.queryByText(`${FILTERS}.smartMoneyFilters`)).not.toBeInTheDocument();
  });
});
