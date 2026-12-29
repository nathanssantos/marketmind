import type { ConfluenceConditionDto, TradingProfile } from '@marketmind/types';
import { buildCreateInput, buildUpdateInput, useAvailableSetups } from '@renderer/hooks/useProfileEditor';
import { useTradingProfiles } from '@renderer/hooks/useTradingProfiles';
import { trpc } from '@renderer/utils/trpc';
import { useCallback, useEffect, useState } from 'react';
import { SETTINGS_OF_OVERRIDE } from './profileEditorConstants';
import { extractConfigOverrides } from './profileEditorUtils';
import type { ProfileOverrideActions } from './profileEditorUtils';

export const useProfileEditorForm = (profile: TradingProfile | null, isOpen: boolean, onClose: () => void) => {
  const {
    createProfile,
    updateProfile,
    updateConfluence,
    isCreatingProfile,
    isUpdatingProfile,
    isUpdatingConfluence,
  } = useTradingProfiles();
  const { setups: availableSetups, isLoading: isLoadingSetups } = useAvailableSetups();
  const { data: defaultConfluenceTemplate } = trpc.tradingProfiles.getDefaultConfluenceTemplate.useQuery(undefined, {
    enabled: isOpen && profile === null,
    staleTime: 5 * 60 * 1000,
  });

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [enabledSetupTypes, setEnabledSetupTypes] = useState<string[]>([]);
  const [maxPositionSize, setMaxPositionSize] = useState<number | undefined>(undefined);
  const [maxConcurrentPositions, setMaxConcurrentPositions] = useState<number | undefined>(undefined);
  const [isDefault, setIsDefault] = useState(false);
  const [overridePositionSize, setOverridePositionSize] = useState(false);
  const [overrideConcurrentPositions, setOverrideConcurrentPositions] = useState(false);
  const [co, setCo] = useState<Record<string, unknown>>({});
  const [confluenceConditions, setConfluenceConditions] = useState<ConfluenceConditionDto[]>([]);

  const isEditing = profile !== null;

  useEffect(() => {
    if (profile) {
      setName(profile.name);
      setDescription(profile.description ?? '');
      setEnabledSetupTypes(profile.enabledSetupTypes);
      setMaxPositionSize(profile.maxPositionSize ?? undefined);
      setMaxConcurrentPositions(profile.maxConcurrentPositions ?? undefined);
      setIsDefault(profile.isDefault);
      setOverridePositionSize(profile.maxPositionSize !== null && profile.maxPositionSize !== undefined);
      setOverrideConcurrentPositions(profile.maxConcurrentPositions !== null && profile.maxConcurrentPositions !== undefined);
      setCo(extractConfigOverrides(profile));
      setConfluenceConditions(profile.confluenceConditions ?? []);
    } else {
      setName('');
      setDescription('');
      setEnabledSetupTypes(availableSetups.map((s) => s.id));
      setMaxPositionSize(undefined);
      setMaxConcurrentPositions(undefined);
      setIsDefault(false);
      setOverridePositionSize(false);
      setOverrideConcurrentPositions(false);
      setCo({});
      setConfluenceConditions(defaultConfluenceTemplate ?? []);
    }
  }, [profile, isOpen, defaultConfluenceTemplate, availableSetups]);

  const isActive = useCallback((key: string) => co[key] !== undefined, [co]);

  const setOv = useCallback((key: string, value: unknown) => {
    setCo((prev) => ({ ...prev, [key]: value }));
  }, []);

  const clearOv = useCallback((key: string) => {
    setCo((prev) => {
      const cleared = [key, ...(SETTINGS_OF_OVERRIDE[key] ?? [])];
      return Object.fromEntries(Object.entries(prev).filter(([name]) => !cleared.includes(name)));
    });
  }, []);

  const tog = useCallback((key: string, defaultValue: unknown) => (checked: boolean) => {
    if (checked) setOv(key, defaultValue);
    else clearOv(key);
  }, [setOv, clearOv]);

  const ovCount = useCallback((keys: string[]) => {
    return keys.filter((k) => co[k] !== undefined).length;
  }, [co]);

  const handleToggleSetup = useCallback((setupId: string) => {
    setEnabledSetupTypes((prev) =>
      prev.includes(setupId) ? prev.filter((id) => id !== setupId) : [...prev, setupId]
    );
  }, []);

  const handleToggleAll = useCallback(() => {
    setEnabledSetupTypes((prev) => {
      const allEnabled = availableSetups.every((s) => prev.includes(s.id));
      return allEnabled ? [] : availableSetups.map((s) => s.id);
    });
  }, [availableSetups]);

  const handleSubmit = async () => {
    if (isEditing && (!name.trim() || enabledSetupTypes.length === 0)) return;

    const editorState = {
      name,
      description,
      enabledSetupTypes,
      maxPositionSize,
      maxConcurrentPositions,
      isDefault,
      overridePositionSize,
      overrideConcurrentPositions,
      configOverrides: co,
    };

    if (profile) {
      await updateProfile(profile.id, buildUpdateInput(editorState));
      await updateConfluence(profile.id, confluenceConditions);
    } else {
      const created = await createProfile(buildCreateInput(editorState));
      if (confluenceConditions.length > 0 && created?.id) {
        await updateConfluence(created.id, confluenceConditions);
      }
    }

    onClose();
  };

  const isSubmitting = isCreatingProfile || isUpdatingProfile || isUpdatingConfluence;
  const canSubmit = isEditing
    ? name.trim().length > 0 && enabledSetupTypes.length > 0 && !isSubmitting
    : confluenceConditions.length > 0 && !isSubmitting;
  const allSetupsEnabled = availableSetups.length > 0 && availableSetups.every((s) => enabledSetupTypes.includes(s.id));
  const enabledCount = enabledSetupTypes.length;

  const overrideActions: ProfileOverrideActions = { co, isActive, setOv, clearOv, tog, ovCount };

  return {
    name, setName,
    description, setDescription,
    enabledSetupTypes,
    maxPositionSize, setMaxPositionSize,
    maxConcurrentPositions, setMaxConcurrentPositions,
    isDefault, setIsDefault,
    confluenceConditions, setConfluenceConditions,
    overridePositionSize, setOverridePositionSize,
    overrideConcurrentPositions, setOverrideConcurrentPositions,
    isEditing,
    isSubmitting,
    canSubmit,
    allSetupsEnabled,
    enabledCount,
    availableSetups,
    isLoadingSetups,
    handleToggleSetup,
    handleToggleAll,
    handleSubmit,
    overrideActions,
  };
};
