export interface ImportedProfile {
  name?: string;
  enabledSetupTypes: string[];
  [field: string]: unknown;
}

export const parseImportedProfile = (json: string): ImportedProfile | null => {
  try {
    const parsed = JSON.parse(json) as Partial<ImportedProfile>;
    return Array.isArray(parsed.enabledSetupTypes) ? parsed as ImportedProfile : null;
  } catch {
    return null;
  }
};
