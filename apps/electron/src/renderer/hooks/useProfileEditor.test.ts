import { describe, expect, it } from 'vitest';
import { buildCreateInput, buildUpdateInput, type ProfileEditorState } from './useProfileEditor';

describe('useProfileEditor', () => {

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
  });
});
