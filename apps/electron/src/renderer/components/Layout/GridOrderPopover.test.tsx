import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { GRID_ORDER_LIMITS, useGridOrderStore } from '@renderer/store/gridOrderStore';
import { GridOrderPopover } from './GridOrderPopover';

const openPopover = async (): Promise<void> => {
  render(
    <ChakraProvider value={defaultSystem}>
      <GridOrderPopover triggerElement={<button>grid</button>} />
    </ChakraProvider>,
  );
  fireEvent.click(screen.getByText('grid'));
  await screen.findByText('chart.gridOrders.title');
};

const moveSlider = (position: number, key: string): void => {
  const slider = screen.getAllByRole('slider', { hidden: true })[position]!;
  fireEvent.focus(slider);
  fireEvent.keyDown(slider, { key });
};

describe('GridOrderPopover', () => {
  beforeEach(() => {
    useGridOrderStore.setState({
      gridSide: 'BUY',
      gridCount: GRID_ORDER_LIMITS.MIN_ORDERS,
      snapEnabled: true,
      snapDistancePx: GRID_ORDER_LIMITS.MIN_SNAP_DISTANCE_PX,
    });
  });

  it('picks the side of the grid', async () => {
    await openPopover();
    fireEvent.click(screen.getByText('chart.gridOrders.sell'));
    expect(useGridOrderStore.getState().gridSide).toBe('SELL');
    fireEvent.click(screen.getByText('chart.gridOrders.buy'));
    expect(useGridOrderStore.getState().gridSide).toBe('BUY');
  });

  it('changes how many orders the grid has and how far the magnet reaches', async () => {
    await openPopover();
    moveSlider(0, 'ArrowRight');
    await waitFor(() => expect(useGridOrderStore.getState().gridCount).toBe(GRID_ORDER_LIMITS.MIN_ORDERS + 1));
    moveSlider(1, 'ArrowRight');
    await waitFor(() => expect(useGridOrderStore.getState().snapDistancePx).toBe(GRID_ORDER_LIMITS.MIN_SNAP_DISTANCE_PX + 1));
    expect(screen.getByText(`${GRID_ORDER_LIMITS.MIN_SNAP_DISTANCE_PX + 1}px`)).toBeInTheDocument();
  });

  it('hides the distance while the magnet is off', async () => {
    await openPopover();
    expect(screen.getByText('chart.gridOrders.snapDistance')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { hidden: true }));
    await waitFor(() => expect(screen.queryByText('chart.gridOrders.snapDistance')).toBeNull());
    expect(useGridOrderStore.getState().snapEnabled).toBe(false);
  });
});
