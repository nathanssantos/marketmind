import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { type AutoTradingConfig, type TradingProfileRow, tradingProfiles } from '../../db/schema';
import { applyProfileOverrides } from '../auto-trading/profile-applicator';

const COLUMNS_THAT_ARE_NOT_SETTINGS = ['id', 'userId', 'name', 'description', 'isDefault', 'confluenceConditions', 'createdAt', 'updatedAt'];

const WALLET_CONFIG = {
  id: 'config-1', walletId: 'wallet-1', leverage: 3, enabledSetupTypes: '["wallet-strategy"]', maxPositionSize: '15', useTrendFilter: true, directionMode: 'auto',
} as AutoTradingConfig;

const settingColumns = Object.keys(getTableColumns(tradingProfiles)).filter((column) => !COLUMNS_THAT_ARE_NOT_SETTINGS.includes(column));

describe('applyProfileOverrides', () => {
  it.each(settingColumns)('applies the profile value of %s', (column) => {
    const profile = { [column]: `profile-${column}` } as unknown as TradingProfileRow;

    expect(applyProfileOverrides(WALLET_CONFIG, profile)).toHaveProperty(column, `profile-${column}`);
  });

  it('applies the cooldown and FVG switches also when they are off', () => {
    const profile = { useCooldown: false, cooldownMinutes: 45, useFvgFilter: false } as TradingProfileRow;

    expect(applyProfileOverrides(WALLET_CONFIG, profile)).toMatchObject({ useCooldown: false, cooldownMinutes: 45, useFvgFilter: false });
  });

  it('keeps the wallet value when the profile has none, and never takes the identity of the profile', () => {
    const profile = { id: 'profile-1', maxPositionSize: null, useTrendFilter: null, directionMode: 'long_only' } as TradingProfileRow;

    expect(applyProfileOverrides(WALLET_CONFIG, profile)).toEqual({ ...WALLET_CONFIG, directionMode: 'long_only' });
  });

  it.each([null, undefined])('returns the wallet settings when the profile is %s', (profile) => {
    expect(applyProfileOverrides(WALLET_CONFIG, profile)).toBe(WALLET_CONFIG);
  });
});
