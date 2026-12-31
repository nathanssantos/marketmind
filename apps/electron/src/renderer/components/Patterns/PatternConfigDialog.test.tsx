import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { PatternDefinition } from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';
import type { UserPattern } from '@renderer/hooks/useUserPatterns';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PatternConfigDialog, type PatternConfigDialogProps } from './PatternConfigDialog';

const HAMMER: PatternDefinition = {
  id: 'hammer',
  label: 'Hammer',
  category: 'reversal-single',
  sentiment: 'bullish',
  bars: 1,
  params: [{ key: 'wickRatio', label: 'Wick ratio', type: 'number', default: 2, min: 1 }],
  constraints: ['body(b0) > 0', 'lowerWick(b0) >= params.wickRatio * body(b0)'],
  description: 'Long lower wick',
};

const HAMMER_ROW: UserPattern = {
  id: 'row-1',
  patternId: HAMMER.id,
  label: HAMMER.label,
  definition: HAMMER,
  isCustom: false,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};

const RISING_KLINES = Array.from({ length: 3 }, (_, index): Kline => ({
  openTime: index,
  closeTime: index + 1,
  open: '10',
  high: '12',
  low: '9',
  close: '11',
  volume: '1',
  quoteVolume: '1',
  trades: 1,
  takerBuyBaseVolume: '1',
  takerBuyQuoteVolume: '1',
}));

const CONSTRAINT_PLACEHOLDER = 'lowerWick(b0) >= params.wickRatio * body(b0)';

const renderDialog = (props: Partial<PatternConfigDialogProps> = {}) => {
  const onSubmit = vi.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <PatternConfigDialog isOpen onClose={vi.fn()} mode="create" onSubmit={onSubmit} {...props} />
    </ChakraProvider>,
  );
  return onSubmit;
};

const type = (field: HTMLElement, value: string) => { fireEvent.change(field, { target: { value } }); };
const save = (label: string) => { fireEvent.click(screen.getByText(label)); };
const constraintFields = () => screen.getAllByPlaceholderText(CONSTRAINT_PLACEHOLDER);

describe('PatternConfigDialog', () => {
  it('needs a name before it creates a pattern, and derives the id from it', () => {
    const onSubmit = renderDialog();
    save('common.create');
    expect(onSubmit).not.toHaveBeenCalled();

    type(screen.getByPlaceholderText('chart.patterns.dialog.labelPlaceholder'), '  My Pat! ');
    save('common.create');

    expect(onSubmit.mock.calls).toEqual([[{
      id: 'my-pat',
      label: 'My Pat!',
      category: 'reversal-single',
      sentiment: 'bullish',
      bars: 1,
      params: [],
      constraints: ['body(b0) > 0'],
    }]]);
  });

  it('saves an unchanged pattern as it was', () => {
    const onSubmit = renderDialog({ mode: 'edit', pattern: HAMMER_ROW });

    save('common.save');

    expect(onSubmit.mock.calls).toEqual([[HAMMER]]);
  });

  it('adds, changes and removes parameters', () => {
    const onSubmit = renderDialog({ mode: 'edit', pattern: HAMMER_ROW });

    fireEvent.click(screen.getByText('chart.patterns.dialog.addParam'));
    const [, addedKey] = screen.getAllByPlaceholderText('wickRatio');
    if (!addedKey) throw new Error('the new parameter is not on screen');
    type(addedKey, 'other');
    type(screen.getByDisplayValue('1'), '7');
    const [removeFirst] = screen.getAllByLabelText('chart.patterns.dialog.removeParam');
    if (!removeFirst) throw new Error('no remove button');
    fireEvent.click(removeFirst);
    save('common.save');

    expect(onSubmit.mock.calls[0]?.[0].params).toEqual([{ key: 'other', label: 'chart.patterns.dialog.newParam', type: 'number', default: 7 }]);
  });

  it('does not save while a constraint is blank or invalid, and tells why', () => {
    const onSubmit = renderDialog({ mode: 'edit', pattern: HAMMER_ROW });

    fireEvent.click(screen.getByText('chart.patterns.dialog.addConstraint'));
    expect(screen.getByText('chart.patterns.dialog.constraintRequired')).toBeDefined();
    const added = constraintFields().at(-1);
    if (!added) throw new Error('no constraint field');
    type(added, 'nope((');
    expect(screen.queryByText('chart.patterns.dialog.constraintRequired')).toBeNull();
    save('common.save');
    expect(onSubmit).not.toHaveBeenCalled();

    type(added, ' body(b0) > 1 ');
    save('common.save');
    expect(onSubmit.mock.calls[0]?.[0].constraints).toEqual([...HAMMER.constraints, 'body(b0) > 1']);
  });

  it('does not save a pattern without constraints', () => {
    const onSubmit = renderDialog({ mode: 'edit', pattern: HAMMER_ROW });

    for (const _constraint of HAMMER.constraints) {
      const [removeFirst] = screen.getAllByLabelText('chart.patterns.dialog.removeConstraint');
      if (removeFirst) fireEvent.click(removeFirst);
    }
    expect(screen.queryByPlaceholderText(CONSTRAINT_PLACEHOLDER)).toBeNull();
    save('common.save');

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('counts the matches on the given klines only when every constraint is valid', () => {
    renderDialog({ previewKlines: RISING_KLINES });
    expect(screen.getByText('chart.patterns.dialog.previewMatches')).toBeDefined();

    const [field] = constraintFields();
    if (!field) throw new Error('no constraint field');
    type(field, 'nope((');

    expect(screen.getByText('chart.patterns.dialog.previewInvalid')).toBeDefined();
  });

  it('shows no preview without enough klines', () => {
    renderDialog({ previewKlines: RISING_KLINES.slice(0, 1) });

    expect(screen.queryByText(/chart\.patterns\.dialog\.preview/)).toBeNull();
  });
});
