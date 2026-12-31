import { describe, expect, it } from 'vitest';
import { parseImportedProfile } from './importedProfile';

describe('parseImportedProfile', () => {
  it('keeps every field of a profile that lists its setups', () => {
    const profile = { name: 'Best', enabledSetupTypes: ['pin-bar'], useTrendFilter: true };
    expect(parseImportedProfile(JSON.stringify(profile))).toEqual(profile);
  });

  it.each(['{', '[]', 'null', '{"name":"No setups"}', '{"enabledSetupTypes":"pin-bar"}'])('refuses %s', (json) => {
    expect(parseImportedProfile(json)).toBeNull();
  });
});
