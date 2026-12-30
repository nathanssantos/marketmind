import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useQuery = vi.fn();

vi.mock('@renderer/utils/trpc', () => ({
  trpc: { autoTrading: { getCapitalLimits: { useQuery } } },
}));

const { useCapitalLimits } = await import('../useBackendAutoTrading');

const tooltip = (): string => renderHook(() => useCapitalLimits('wallet-1', 'FUTURES')).result.current.formatCapitalTooltip();

describe('useCapitalLimits', () => {
  beforeEach(() => {
    useQuery.mockReset();
  });

  it('says nothing while the limits are unknown', () => {
    useQuery.mockReturnValue({ data: undefined });
    expect(tooltip()).toBe('');
  });

  it('shows the value the robot puts in each order', () => {
    useQuery.mockReturnValue({ data: { walletBalance: 1234.5, positionSizePercent: 10, orderValue: 123.45 } });
    expect(tooltip()).toBe('$1234.50 × 10% | Per position: $123.45');
  });
});
