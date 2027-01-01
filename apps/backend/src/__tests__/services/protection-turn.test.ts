import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LONGEST_PROTECTION_TURN_MS, withProtectionTurn } from '../../services/protection/protection-turn';

const EXECUTION = 'execution-1';
const never = (): Promise<never> => new Promise(() => undefined);

describe('the turn to change the stop or target of a trade', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs one change at a time, in the order they were asked', async () => {
    const steps: string[] = [];
    let finishFirst: () => void = () => undefined;
    const first = withProtectionTurn(EXECUTION, async () => {
      steps.push('first starts');
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      steps.push('first ends');
    });
    const second = withProtectionTurn(EXECUTION, async () => {
      steps.push('second');
    });
    await vi.advanceTimersByTimeAsync(LONGEST_PROTECTION_TURN_MS - 1);
    expect(steps).toEqual(['first starts']);

    finishFirst();
    await Promise.all([first, second]);

    expect(steps).toEqual(['first starts', 'first ends', 'second']);
  });

  it('lets the next one in when a request never answers', async () => {
    void withProtectionTurn(EXECUTION, never);
    const next = vi.fn(async () => 'done');
    const running = withProtectionTurn(EXECUTION, next);

    await vi.advanceTimersByTimeAsync(LONGEST_PROTECTION_TURN_MS - 1);
    expect(next).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(await running).toBe('done');
  });

  it('gives a failure to its caller only, and goes on', async () => {
    const failed = withProtectionTurn(EXECUTION, async () => {
      throw new Error('refused');
    });
    const next = withProtectionTurn(EXECUTION, async () => 'done');

    await expect(failed).rejects.toThrow('refused');
    expect(await next).toBe('done');
  });

  it('does not make another trade wait', async () => {
    void withProtectionTurn('stuck-execution', never);

    expect(await withProtectionTurn('other-execution', async () => 'done')).toBe('done');
  });
});
