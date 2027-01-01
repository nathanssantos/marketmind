import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomSymbolsTab } from './CustomSymbolsTab';

const mocks = vi.hoisted(() => ({ create: vi.fn(), remove: vi.fn(), rebalance: vi.fn(), toast: vi.fn() }));

vi.mock('@renderer/hooks/useBackendCustomSymbols', () => ({
  useBackendCustomSymbols: () => ({
    customSymbols: {
      data: [{
        id: 7,
        symbol: 'POLITIFI',
        name: 'Politics',
        category: 'politics',
        lastRebalancedAt: null,
        components: [{ id: 1, symbol: 'TRUMPUSDT', weight: 0.6 }],
      }],
    },
    createCustomSymbol: { mutateAsync: mocks.create, isPending: false },
    deleteCustomSymbol: { mutateAsync: mocks.remove, isPending: false },
    rebalanceCustomSymbol: { mutateAsync: mocks.rebalance, isPending: false },
  }),
}));

vi.mock('@renderer/utils/toaster', () => ({ toaster: { create: mocks.toast } }));

const renderTab = () => {
  render(<ChakraProvider value={defaultSystem}><CustomSymbolsTab /></ChakraProvider>);
};

const type = (field: HTMLElement | undefined, value: string) => {
  if (!field) throw new Error('the field is not on screen');
  fireEvent.change(field, { target: { value } });
};

const fillIndex = () => {
  type(screen.getByPlaceholderText('customSymbols.symbolPlaceholder'), 'abc');
  type(screen.getByPlaceholderText('customSymbols.namePlaceholder'), 'My index');
  const [first, second] = screen.getAllByPlaceholderText('customSymbols.symbolExample');
  type(first, 'aaa');
  type(second, 'bbb');
  type(screen.getAllByPlaceholderText('customSymbols.coingeckoId')[1], 'gecko');
};

describe('CustomSymbolsTab actions', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('shows the weight of each component as a percentage', () => {
    renderTab();

    expect(screen.getByText('TRUMPUSDT 60.0%')).toBeDefined();
  });

  it('creates an index only when the symbol, the name and every component are filled', async () => {
    renderTab();
    fireEvent.click(screen.getByText('customSymbols.createIndex'));
    expect(mocks.create).not.toHaveBeenCalled();

    fillIndex();
    fireEvent.click(screen.getByText('customSymbols.createIndex'));

    await waitFor(() => {
      expect(mocks.create.mock.calls).toEqual([[{
        symbol: 'ABC',
        name: 'My index',
        category: 'other',
        baseValue: 100,
        weightingMethod: 'CAPPED_MARKET_CAP',
        capPercent: 40,
        rebalanceIntervalDays: 30,
        components: [
          { symbol: 'AAA', marketType: 'FUTURES', coingeckoId: undefined },
          { symbol: 'BBB', marketType: 'FUTURES', coingeckoId: 'gecko' },
        ],
      }]]);
    });
    await waitFor(() => { expect(screen.queryByDisplayValue('My index')).toBeNull(); });
  });

  it('sends no cap with a method that has none', async () => {
    renderTab();
    fillIndex();

    fireEvent.click(screen.getByText('customSymbols.methods.EQUAL'));
    expect(screen.queryByText('customSymbols.capPercent')).toBeNull();
    fireEvent.click(screen.getByText('customSymbols.createIndex'));

    await waitFor(() => { expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ weightingMethod: 'EQUAL', capPercent: undefined }); });
  });

  it('keeps what was typed and reports the failure when the index is refused', async () => {
    mocks.create.mockRejectedValue(new Error('taken'));
    renderTab();
    fillIndex();

    fireEvent.click(screen.getByText('customSymbols.createIndex'));

    await waitFor(() => {
      expect(mocks.toast.mock.calls).toEqual([[{ title: 'common.error', description: 'Error: taken', type: 'error' }]]);
    });
    expect(screen.getByDisplayValue('My index')).toBeDefined();
  });

  it('lets a component be removed only while more than two are left', () => {
    renderTab();
    expect(screen.queryByLabelText('common.remove')).toBeNull();

    fireEvent.click(screen.getByLabelText('common.add'));
    const [removeFirst] = screen.getAllByLabelText('common.remove');
    if (!removeFirst) throw new Error('no remove button');
    fireEvent.click(removeFirst);

    expect(screen.getAllByPlaceholderText('customSymbols.symbolExample')).toHaveLength(2);
    expect(screen.queryByLabelText('common.remove')).toBeNull();
  });

  it.each([
    ['customSymbols.rebalance', mocks.rebalance],
    ['common.delete', mocks.remove],
  ])('sends the id on %s and reports a failure', async (label, send) => {
    send.mockRejectedValue(new Error('no'));
    renderTab();

    fireEvent.click(screen.getByLabelText(label));

    expect(send.mock.calls).toEqual([[7]]);
    await waitFor(() => { expect(mocks.toast).toHaveBeenCalledWith({ title: 'common.error', description: 'Error: no', type: 'error' }); });
  });
});
