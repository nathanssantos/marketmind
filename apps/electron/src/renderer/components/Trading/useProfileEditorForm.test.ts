import type { TradingProfile } from '@marketmind/types';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useProfileEditorForm } from './useProfileEditorForm';

const { updateProfile, NO_SETUPS } = vi.hoisted(() => ({ updateProfile: vi.fn(async () => undefined), NO_SETUPS: [] }));

vi.mock('@renderer/hooks/useTradingProfiles', () => ({
  useTradingProfiles: () => ({ updateProfile, createProfile: vi.fn(), updateConfluence: vi.fn() }),
}));
vi.mock('@renderer/hooks/useProfileEditor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/hooks/useProfileEditor')>()),
  useAvailableSetups: () => ({ setups: NO_SETUPS, isLoading: false }),
}));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: { tradingProfiles: { getDefaultConfluenceTemplate: { useQuery: () => ({ data: undefined }) } } },
}));

const PROFILE: TradingProfile = {
  id: 'profile-1', userId: 'user-1', name: 'Swing', enabledSetupTypes: ['breakout-retest'], confluenceConditions: [], isDefault: false,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  maxPositionSize: 20, maxConcurrentPositions: 3, useCooldown: true, cooldownMinutes: 45, useChoppinessFilter: true, choppinessThresholdHigh: 60, choppinessThresholdLow: 40, useAdxFilter: true,
};

const editProfile = () => renderHook(() => useProfileEditorForm(PROFILE, true, vi.fn())).result;

describe('saving an edited profile', () => {
  beforeEach(() => {
    updateProfile.mockClear();
  });

  it('clears the size and the number of positions when their overrides are turned off', async () => {
    const form = editProfile();
    act(() => {
      form.current.setOverridePositionSize(false);
      form.current.setOverrideConcurrentPositions(false);
    });

    await act(() => form.current.handleSubmit());

    expect(updateProfile).toHaveBeenCalledWith(PROFILE.id, expect.objectContaining({ maxPositionSize: null, maxConcurrentPositions: null }));
  });

  it.each([
    ['useCooldown', { useCooldown: null, cooldownMinutes: null }],
    ['useChoppinessFilter', { useChoppinessFilter: null, choppinessThresholdHigh: null, choppinessThresholdLow: null }],
  ])('clears the values that belong to %s together with it', async (override, cleared) => {
    const form = editProfile();
    act(() => form.current.overrideActions.tog(override, true)(false));

    await act(() => form.current.handleSubmit());

    expect(updateProfile).toHaveBeenCalledWith(PROFILE.id, expect.objectContaining({ ...cleared, useAdxFilter: true }));
  });
});
