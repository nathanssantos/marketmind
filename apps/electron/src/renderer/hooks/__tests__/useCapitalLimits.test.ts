import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useQuery = vi.fn();

vi.mock('@renderer/utils/trpc', () => ({
  trpc: { autoTrading: { getCapitalLimits: { useQuery } } },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values: Record<string, unknown>) => `${key} ${JSON.stringify(values)}` }),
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
    expect(tooltip()).toBe(
      'tradingProfiles.dynamicSelection.capitalTooltip {"balance":"$1234.50","percent":10,"value":"$123.45"}',
    );
  });
});
