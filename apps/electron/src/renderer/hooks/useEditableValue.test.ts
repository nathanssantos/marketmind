import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useEditableValue } from './useEditableValue';

const renderEditable = (stored: string) =>
  renderHook(({ value }: { value: string }) => {
    const [text, setText] = useEditableValue(value);
    return { text, setText };
  }, { initialProps: { value: stored } });

describe('useEditableValue', () => {
  it('keeps what was typed while the stored value stays the same', () => {
    const { result, rerender } = renderEditable('10');
    act(() => result.current.setText('12'));
    rerender({ value: '10' });
    expect(result.current.text).toBe('12');
  });

  it('takes a new stored value over what was typed', () => {
    const { result, rerender } = renderEditable('10');
    act(() => result.current.setText('12'));
    rerender({ value: '15' });
    expect(result.current.text).toBe('15');
  });

  it('accepts a stored value that is not a number without rendering forever', () => {
    const { result } = renderHook(() => useEditableValue(NaN));
    expect(result.current[0]).toBeNaN();
  });
});
