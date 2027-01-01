import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { UserIndicator } from '@marketmind/trading-core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IndicatorLibrary } from './IndicatorLibrary';

const { send, indicators } = vi.hoisted(() => {
  const saved: UserIndicator[] = [
    { id: 'ind-1', catalogType: 'ema', label: 'EMA 50', params: { period: 50, color: '#00e676', lineWidth: 1 }, isCustom: true },
  ];
  return {
    indicators: saved,
    send: { create: vi.fn(), update: vi.fn(), remove: vi.fn(), duplicate: vi.fn(), reset: vi.fn() },
  };
});

vi.mock('@renderer/hooks', () => ({
  useUserIndicators: () => ({
    indicators,
    isLoading: false,
    ...Object.fromEntries(Object.entries(send).map(([name, mutateAsync]) => [name, { mutateAsync, isPending: false }])),
  }),
}));

const renderLibrary = () => {
  render(<ChakraProvider value={defaultSystem}><IndicatorLibrary /></ChakraProvider>);
};

describe('IndicatorLibrary actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sums up the parameters without the cosmetic ones', () => {
    renderLibrary();

    expect(screen.getByText('period=50')).toBeDefined();
    expect(screen.getByText('settings.indicators.custom')).toBeDefined();
  });

  it('duplicates the indicator of the row', () => {
    renderLibrary();

    fireEvent.click(screen.getByLabelText('settings.indicators.duplicate'));

    expect(send.duplicate.mock.calls).toEqual([[{ id: 'ind-1' }]]);
  });

  it('opens the indicator of the row to edit it, and saves it', async () => {
    renderLibrary();
    fireEvent.click(screen.getByLabelText('common.edit'));

    fireEvent.change(await screen.findByDisplayValue('EMA 50'), { target: { value: ' Trend ' } });
    fireEvent.click(screen.getByText('common.save'));

    await waitFor(() => { expect(send.update.mock.calls).toEqual([[{ id: 'ind-1', label: 'Trend', params: indicators[0]?.params }]]); });
  });

  it.each([
    ['settings.indicators.reset', 'settings.indicators.resetTitle', send.reset, []],
    ['common.delete', 'settings.indicators.deleteTitle', send.remove, [{ id: 'ind-1' }]],
  ])('asks before it runs %s', async (action, question, mutation, sent) => {
    renderLibrary();
    const [button] = [...screen.queryAllByLabelText(action), ...screen.queryAllByText(action)];
    if (!button) throw new Error(`${action} is not on screen`);

    fireEvent.click(button);
    expect(await screen.findByText(question)).toBeDefined();
    expect(mutation).not.toHaveBeenCalled();
    const confirm = screen.getAllByText('common.delete').at(-1);
    if (!confirm) throw new Error('no confirm button');
    fireEvent.click(confirm);

    await waitFor(() => { expect(mutation.mock.calls).toEqual([sent]); });
  });
});
