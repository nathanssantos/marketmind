import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDebounce } from './useDebounce';

const DELAY_MS = 100;

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

const renderDebounced = <T,>(initial: T) =>
  renderHook(({ value }: { value: T }) => useDebounce(value, DELAY_MS), { initialProps: { value: initial } });

describe('useDebounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should return initial value immediately', () => {
    const { result } = renderDebounced('initial');

    expect(result.current).toBe('initial');
  });

  it('should change the value only when the whole delay has passed', () => {
    const { result, rerender } = renderDebounced('initial');

    rerender({ value: 'updated' });
    advance(DELAY_MS - 1);
    expect(result.current).toBe('initial');

    advance(1);
    expect(result.current).toBe('updated');
  });

  it('should return only the last of several rapid changes, one delay after it', () => {
    const { result, rerender } = renderDebounced('initial');

    for (const value of ['update1', 'update2', 'update3']) {
      rerender({ value });
      advance(DELAY_MS - 1);
      expect(result.current).toBe('initial');
    }

    advance(1);
    expect(result.current).toBe('update3');
  });

  it.each([
    { kind: 'numbers', initial: 0, updated: 42 },
    { kind: 'objects', initial: { name: 'John', age: 30 }, updated: { name: 'Jane', age: 25 } },
    { kind: 'arrays', initial: [1, 2, 3], updated: [4, 5, 6] },
  ])('should work with $kind', ({ initial, updated }) => {
    const { result, rerender } = renderDebounced<unknown>(initial);
    expect(result.current).toBe(initial);

    rerender({ value: updated });
    advance(DELAY_MS);
    expect(result.current).toBe(updated);
  });
});
