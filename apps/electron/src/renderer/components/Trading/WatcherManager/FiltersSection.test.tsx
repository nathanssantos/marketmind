import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FiltersSection, type FiltersSectionProps } from './FiltersSection';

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

  it('moves the confluence score one whole point at a time', async () => {
    const onConfluenceMinScoreChange = vi.fn();
    render(
      <ChakraProvider value={defaultSystem}>
        <FiltersSection
          config={{ useConfluenceScoring: true } as FiltersSectionProps['config']}
          onFilterToggle={vi.fn()}
          isPending={false}
          confluenceMinScore={60}
          onConfluenceMinScoreChange={onConfluenceMinScoreChange}
        />
      </ChakraProvider>,
    );

    const slider = screen.getByRole('slider', { hidden: true });
    fireEvent.focus(slider);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });

    await waitFor(() => expect(onConfluenceMinScoreChange).toHaveBeenCalledWith(61));
  });
});
