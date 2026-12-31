import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { UserIndicator } from '@marketmind/trading-core';
import type { ConfluenceConditionDto } from '@marketmind/types';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfluenceEditor } from './ConfluenceEditor';

const RSI: UserIndicator = { id: 'rsi-1', catalogType: 'rsi', label: 'RSI 14', params: { period: 14 }, isCustom: false };

const conditionOf = (id: string, order: number, patch: Partial<ConfluenceConditionDto> = {}): ConfluenceConditionDto => ({
  id,
  userIndicatorId: RSI.id,
  timeframe: '1h',
  op: 'gt',
  threshold: 70,
  tier: 'required',
  side: 'LONG',
  weight: 1.5,
  enabled: true,
  order,
  ...patch,
});

const FIRST = conditionOf('a', 0);
const SECOND = conditionOf('b', 1, { op: 'between', threshold: [20, 80], side: 'SHORT', tier: 'preferred' });
const THIRD = conditionOf('c', 2, { userIndicatorId: 'gone' });

const renderEditor = (conditions: ConfluenceConditionDto[] = [THIRD, FIRST, SECOND]) => {
  const onChange = vi.fn<(next: ConfluenceConditionDto[]) => void>();
  render(
    <ChakraProvider value={defaultSystem}>
      <ConfluenceEditor conditions={conditions} availableIndicators={[RSI]} onChange={onChange} />
    </ChakraProvider>,
  );
  return onChange;
};

const clickNth = (label: string, index: number) => {
  const button = screen.getAllByLabelText(label)[index];
  if (!button) throw new Error(`no "${label}" number ${index}`);
  fireEvent.click(button);
};

const sentOrder = (onChange: ReturnType<typeof renderEditor>) =>
  onChange.mock.calls[0]?.[0].map(({ id, order }) => [id, order]);

describe('ConfluenceEditor actions', () => {
  it('lists the conditions in order, and tells when an indicator is missing', () => {
    const { container } = render(
      <ChakraProvider value={defaultSystem}>
        <ConfluenceEditor conditions={[THIRD, SECOND, FIRST]} availableIndicators={[RSI]} onChange={vi.fn()} />
      </ChakraProvider>,
    );
    const { textContent } = container;

    expect(textContent.indexOf(' 70')).toBeLessThan(textContent.indexOf('[20, 80]'));
    expect(textContent.indexOf('[20, 80]')).toBeLessThan(textContent.indexOf('confluence.editor.missing'));
  });

  it.each([
    ['confluence.editor.moveDown', 0, [['b', 0], ['a', 1], ['c', 2]]],
    ['confluence.editor.moveUp', 2, [['a', 0], ['c', 1], ['b', 2]]],
    ['common.delete', 1, [['a', 0], ['c', 1]]],
  ])('%s on row %i numbers the conditions again', (label, row, order) => {
    const onChange = renderEditor();

    clickNth(label, row);

    expect(sentOrder(onChange)).toEqual(order);
  });

  it('cannot move the first one up nor the last one down', () => {
    const onChange = renderEditor();

    clickNth('confluence.editor.moveUp', 0);
    clickNth('confluence.editor.moveDown', 2);

    expect(onChange).not.toHaveBeenCalled();
  });

  it('switches one condition off', async () => {
    const onChange = renderEditor([FIRST]);

    fireEvent.click(screen.getByRole('checkbox'));

    await waitFor(() => { expect(onChange.mock.calls).toEqual([[[{ ...FIRST, enabled: false }]]]); });
  });

  it('opens a condition with its values and keeps its identity when it is saved', () => {
    const onChange = renderEditor([{ ...FIRST, enabled: false }]);

    clickNth('common.edit', 0);
    fireEvent.change(screen.getByDisplayValue('70'), { target: { value: '75' } });
    fireEvent.click(screen.getByText('common.save'));

    expect(onChange.mock.calls).toEqual([[[{ ...FIRST, enabled: false, threshold: 75 }]]]);
    expect(screen.queryByText('common.save')).toBeNull();
  });

  it('adds an enabled condition at the end', () => {
    const onChange = renderEditor([FIRST]);

    fireEvent.click(screen.getByText('confluence.editor.add'));
    fireEvent.click(screen.getByText('common.save'));

    expect(onChange.mock.calls[0]?.[0]).toEqual([
      FIRST,
      {
        id: expect.any(String),
        userIndicatorId: RSI.id,
        timeframe: 'current',
        op: 'gt',
        threshold: undefined,
        tier: 'required',
        side: 'BOTH',
        weight: 1,
        enabled: true,
        order: 1,
      },
    ]);
  });
});
