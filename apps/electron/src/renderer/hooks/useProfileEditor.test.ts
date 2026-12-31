import { describe, expect, it } from 'vitest';
import {
  buildCreateInput,
  buildUpdateInput,
  canSubmitProfile,
  getInitialState,
  toggleSetup,
  type ProfileEditorState,
} from './useProfileEditor';

describe('useProfileEditor', () => {
  describe('getInitialState', () => {
    it('should return empty state when profile is null', () => {
      const state = getInitialState(null);

      expect(state).toEqual({
        name: '',
        description: '',
        enabledSetupTypes: [],
        maxPositionSize: undefined,
        maxConcurrentPositions: undefined,
        isDefault: false,
        overridePositionSize: false,
        overrideConcurrentPositions: false,
        configOverrides: {},
      });
    });

    it('should populate state from profile', () => {
      const profile = {
        id: 'test-id',
        userId: 'user-id',
        name: 'Test Profile',
        description: 'Test description',
        enabledSetupTypes: ['larry-williams-9-1', 'keltner-breakout-optimized'],
        maxPositionSize: 10,
        maxConcurrentPositions: 3,
        isDefault: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const state = getInitialState(profile);

      expect(state).toEqual({
        name: 'Test Profile',
        description: 'Test description',
        enabledSetupTypes: ['larry-williams-9-1', 'keltner-breakout-optimized'],
        maxPositionSize: 10,
        maxConcurrentPositions: 3,
        isDefault: true,
        overridePositionSize: true,
        overrideConcurrentPositions: true,
        configOverrides: {},
      });
    });

    it('should handle profile with null optional fields', () => {
      const profile = {
        id: 'test-id',
        userId: 'user-id',
        name: 'Minimal Profile',
        description: null,
        enabledSetupTypes: ['larry-williams-9-1'],
        maxPositionSize: null,
        maxConcurrentPositions: null,
        isDefault: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const state = getInitialState(profile);

      expect(state.description).toBe('');
      expect(state.maxPositionSize).toBeUndefined();
      expect(state.maxConcurrentPositions).toBeUndefined();
      expect(state.overridePositionSize).toBe(false);
      expect(state.overrideConcurrentPositions).toBe(false);
    });
  });

  describe('toggleSetup', () => {
    it('should add setup when not present', () => {
      const result = toggleSetup([], 'larry-williams-9-1');
      expect(result).toEqual(['larry-williams-9-1']);
    });

    it('should remove setup when present', () => {
      const result = toggleSetup(['larry-williams-9-1', 'larry-williams-9-2'], 'larry-williams-9-1');
      expect(result).toEqual(['larry-williams-9-2']);
    });

    it('should add to existing setups', () => {
      const result = toggleSetup(['larry-williams-9-1'], 'keltner-breakout-optimized');
      expect(result).toEqual(['larry-williams-9-1', 'keltner-breakout-optimized']);
    });

    it('should return empty array when removing last setup', () => {
      const result = toggleSetup(['larry-williams-9-1'], 'larry-williams-9-1');
      expect(result).toEqual([]);
    });
  });

  describe('canSubmitProfile', () => {
    const validState: ProfileEditorState = {
      name: 'Test Profile',
      description: '',
      enabledSetupTypes: ['larry-williams-9-1'],
      maxPositionSize: undefined,
      maxConcurrentPositions: undefined,
      isDefault: false,
      overridePositionSize: false,
      overrideConcurrentPositions: false,
      configOverrides: {},
    };

    it('should return true for valid state', () => {
      expect(canSubmitProfile(validState, false)).toBe(true);
    });

    it('should return false when name is empty', () => {
      expect(canSubmitProfile({ ...validState, name: '' }, false)).toBe(false);
    });

    it('should return false when name is only whitespace', () => {
      expect(canSubmitProfile({ ...validState, name: '   ' }, false)).toBe(false);
    });

    it('should return false when no setups enabled', () => {
      expect(canSubmitProfile({ ...validState, enabledSetupTypes: [] }, false)).toBe(false);
    });

    it('should return false when submitting', () => {
      expect(canSubmitProfile(validState, true)).toBe(false);
    });

    it('should return true with minimal valid data', () => {
      const minimalState: ProfileEditorState = {
        name: 'a',
        description: '',
        enabledSetupTypes: ['larry-williams-9-1'],
        maxPositionSize: undefined,
        maxConcurrentPositions: undefined,
        isDefault: false,
        overridePositionSize: false,
        overrideConcurrentPositions: false,
        configOverrides: {},
      };
      expect(canSubmitProfile(minimalState, false)).toBe(true);
    });
  });

  describe('buildCreateInput', () => {
    it('should build input with required fields only', () => {
      const state: ProfileEditorState = {
        name: '  Test Profile  ',
        description: '',
        enabledSetupTypes: ['larry-williams-9-1', 'larry-williams-9-2'],
        maxPositionSize: undefined,
        maxConcurrentPositions: undefined,
        isDefault: false,
        overridePositionSize: false,
        overrideConcurrentPositions: false,
        configOverrides: {},
      };

      const input = buildCreateInput(state);

      expect(input.name).toBe('Test Profile');
      expect(input.description).toBeUndefined();
      expect(input.enabledSetupTypes).toEqual(['larry-williams-9-1', 'larry-williams-9-2']);
      expect(input.maxPositionSize).toBeUndefined();
      expect(input.maxConcurrentPositions).toBeUndefined();
      expect(input.isDefault).toBe(false);
    });

    it('should include description when provided', () => {
      const state: ProfileEditorState = {
        name: 'Test',
        description: '  A description  ',
        enabledSetupTypes: ['larry-williams-9-1'],
        maxPositionSize: undefined,
        maxConcurrentPositions: undefined,
        isDefault: false,
        overridePositionSize: false,
        overrideConcurrentPositions: false,
        configOverrides: {},
      };

      const input = buildCreateInput(state);

      expect(input.description).toBe('A description');
    });

    it('should include risk overrides when enabled', () => {
      const state: ProfileEditorState = {
        name: 'Test',
        description: '',
        enabledSetupTypes: ['larry-williams-9-1'],
        maxPositionSize: 15,
        maxConcurrentPositions: 5,
        isDefault: true,
        overridePositionSize: true,
        overrideConcurrentPositions: true,
        configOverrides: {},
      };

      const input = buildCreateInput(state);

      expect(input.maxPositionSize).toBe(15);
      expect(input.maxConcurrentPositions).toBe(5);
      expect(input.isDefault).toBe(true);
    });

    it('should not include risk overrides when disabled', () => {
      const state: ProfileEditorState = {
        name: 'Test',
        description: '',
        enabledSetupTypes: ['larry-williams-9-1'],
        maxPositionSize: 15,
        maxConcurrentPositions: 5,
        isDefault: false,
        overridePositionSize: false,
        overrideConcurrentPositions: false,
        configOverrides: {},
      };

      const input = buildCreateInput(state);

      expect(input.maxPositionSize).toBeUndefined();
      expect(input.maxConcurrentPositions).toBeUndefined();
    });

    it('should spread config overrides into input', () => {
      const state: ProfileEditorState = {
        name: 'Test',
        description: '',
        enabledSetupTypes: ['larry-williams-9-1'],
        maxPositionSize: undefined,
        maxConcurrentPositions: undefined,
        isDefault: false,
        overridePositionSize: false,
        overrideConcurrentPositions: false,
        configOverrides: { tradingMode: 'auto', useTrendFilter: true },
      };

      const input = buildCreateInput(state);

      expect(input.tradingMode).toBe('auto');
      expect(input.useTrendFilter).toBe(true);
    });
  });

  describe('buildUpdateInput', () => {
    it('should build update input with nulled overrides for unset keys', () => {
      const state: ProfileEditorState = {
        name: 'Updated Profile',
        description: 'Updated description',
        enabledSetupTypes: ['keltner-breakout-optimized'],
        maxPositionSize: 20,
        maxConcurrentPositions: undefined,
        isDefault: true,
        overridePositionSize: true,
        overrideConcurrentPositions: false,
        configOverrides: { tradingMode: 'semi_assisted' },
      };

      const input = buildUpdateInput(state);

      expect(input.name).toBe('Updated Profile');
      expect(input.description).toBe('Updated description');
      expect(input.maxPositionSize).toBe(20);
      expect(input.tradingMode).toBe('semi_assisted');
      expect(input.useTrendFilter).toBeNull();
    });

    it('clears the risk overrides that were turned off or left empty', () => {
      const state: ProfileEditorState = {
        ...getInitialState(null), name: 'Test', maxPositionSize: 20, overridePositionSize: false, maxConcurrentPositions: undefined, overrideConcurrentPositions: true,
      };

      expect(buildUpdateInput(state)).toMatchObject({ maxPositionSize: null, maxConcurrentPositions: null });
    });

    it.each([
      { maxPositionSize: 10, overridePositionSize: true, saved: 10 },
      { maxPositionSize: undefined, overridePositionSize: false, saved: 50 },
    ])('saves a position size of $saved when the maximum of the profile is $maxPositionSize', ({ saved, ...limit }) => {
      const state: ProfileEditorState = { ...getInitialState(null), name: 'Test', configOverrides: { positionSizePercent: 50 }, ...limit };

      expect(buildUpdateInput(state).positionSizePercent).toBe(saved);
      expect(buildCreateInput(state).positionSizePercent).toBe(saved);
    });
  });
});
