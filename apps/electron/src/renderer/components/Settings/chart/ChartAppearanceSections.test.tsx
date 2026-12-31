import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { DEFAULT_CHART_APPEARANCE } from '@renderer/constants/defaults';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChartAppearanceSections } from './ChartAppearanceSections';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('saves two numbers typed in a row, once, when the typing stops', () => {
  const onConfigChange = vi.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <ChartAppearanceSections config={DEFAULT_CHART_APPEARANCE} onConfigChange={onConfigChange} />
    </ChakraProvider>,
  );
  const [rightMargin, volumeHeightRatio] = screen.getAllByRole('spinbutton') as [HTMLElement, HTMLElement];

  fireEvent.change(rightMargin, { target: { value: '90' } });
  fireEvent.change(volumeHeightRatio, { target: { value: '0.4' } });
  act(() => { vi.runAllTimers(); });

  expect(onConfigChange.mock.calls).toEqual([[{ ...DEFAULT_CHART_APPEARANCE, rightMargin: 90, volumeHeightRatio: 0.4 }]]);
});
