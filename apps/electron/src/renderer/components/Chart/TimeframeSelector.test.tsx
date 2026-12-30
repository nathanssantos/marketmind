import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TimeframeSelector } from './TimeframeSelector';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const FOLLOW = 'Same as the trade';

const open = (props: Partial<Parameters<typeof TimeframeSelector>[0]>) => {
  const onTimeframeChange = vi.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <TimeframeSelector selectedTimeframe="1h" onTimeframeChange={onTimeframeChange} {...props} />
    </ChakraProvider>,
  );
  const trigger = screen.getByRole('button', { name: 'chart.controls.timeframe' });
  fireEvent.click(trigger);
  return { trigger, onTimeframeChange };
};

describe('TimeframeSelector', () => {
  it('offers only timeframes by default', async () => {
    open({});
    expect(await screen.findByText('4h')).toBeTruthy();
    expect(screen.queryByText(FOLLOW)).toBeNull();
  });

  it('shows the unset option on the button while no timeframe is chosen', () => {
    const { trigger } = open({ selectedTimeframe: null, unsetOption: { label: FOLLOW, onSelect: vi.fn() } });
    expect(trigger.textContent).toBe(FOLLOW);
  });

  it('unsets without choosing a timeframe', async () => {
    const onSelect = vi.fn();
    const { onTimeframeChange } = open({ unsetOption: { label: FOLLOW, onSelect } });
    fireEvent.click(await screen.findByText(FOLLOW));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onTimeframeChange).not.toHaveBeenCalled();
  });
});
