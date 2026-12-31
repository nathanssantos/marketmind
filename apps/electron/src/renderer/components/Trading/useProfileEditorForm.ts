import type { ConfluenceConditionDto, TradingProfile } from '@marketmind/types';
import {
  buildCreateInput,
  buildUpdateInput,
  useAvailableSetups,
  type AvailableSetup,
  type ProfileEditorState,
} from '@renderer/hooks/useProfileEditor';
import { useTradingProfiles } from '@renderer/hooks/useTradingProfiles';
import { trpc } from '@renderer/utils/trpc';
import { useOnChange } from '@renderer/hooks/useOnChange';
import { useCallback, useState } from 'react';
import { extractConfigOverrides, type ProfileOverrideActions, type ProfileOverrides } from './profileOverrides';
import { useProfileOverrides } from './useProfileOverrides';

const TEMPLATE_STALE_MS = 300_000;

export type ProfileDraft = Omit<ProfileEditorState, 'configOverrides'> & {
  confluenceConditions: ConfluenceConditionDto[];
};

const EMPTY_DRAFT: ProfileDraft = {
  name: '',
  description: '',
  enabledSetupTypes: [],
  maxPositionSize: undefined,
  maxConcurrentPositions: undefined,
  isDefault: false,
  overridePositionSize: false,
  overrideConcurrentPositions: false,
  confluenceConditions: [],
};

const draftOfProfile = (profile: TradingProfile): ProfileDraft => {
  const maxPositionSize = profile.maxPositionSize ?? undefined;
  const maxConcurrentPositions = profile.maxConcurrentPositions ?? undefined;
  return {
    name: profile.name,
    description: profile.description ?? '',
    enabledSetupTypes: profile.enabledSetupTypes,
    maxPositionSize,
    maxConcurrentPositions,
    isDefault: profile.isDefault,
    overridePositionSize: maxPositionSize !== undefined,
    overrideConcurrentPositions: maxConcurrentPositions !== undefined,
    confluenceConditions: profile.confluenceConditions,
  };
};

const toggled = (setupTypes: string[], setupId: string): string[] =>
  (setupTypes.includes(setupId) ? setupTypes.filter((id) => id !== setupId) : [...setupTypes, setupId]);

export interface ProfileEditorForm {
  draft: ProfileDraft;
  changeDraft: (changes: Partial<ProfileDraft>) => void;
  overrideActions: ProfileOverrideActions;
  availableSetups: AvailableSetup[];
  isLoadingSetups: boolean;
  areAllSetupsEnabled: boolean;
  handleToggleSetup: (setupId: string) => void;
  handleToggleAll: () => void;
  isEditing: boolean;
  isSubmitting: boolean;
  canSubmit: boolean;
  handleSubmit: () => Promise<void>;
}

export const useProfileEditorForm = (
  profile: TradingProfile | null,
  isOpen: boolean,
  onClose: () => void,
): ProfileEditorForm => {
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
    staleTime: TEMPLATE_STALE_MS,
  });

  const storedDraft = (): ProfileDraft => (profile
    ? draftOfProfile(profile)
    : {
        ...EMPTY_DRAFT,
        enabledSetupTypes: availableSetups.map(({ id }) => id),
        confluenceConditions: defaultConfluenceTemplate ?? [],
      });
  const storedOverrides = (): ProfileOverrides => (profile ? extractConfigOverrides(profile) : {});
  const [draft, setDraft] = useState(storedDraft);
  const [configOverrides, setConfigOverrides] = useState(storedOverrides);
  useOnChange([profile, isOpen, defaultConfluenceTemplate, availableSetups], () => {
    setDraft(storedDraft());
    setConfigOverrides(storedOverrides());
  });
  const overrideActions = useProfileOverrides(configOverrides, setConfigOverrides);

  const { name, enabledSetupTypes, confluenceConditions } = draft;
  const isEditing = profile !== null;

  const changeDraft = useCallback((changes: Partial<ProfileDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
  }, []);

  const handleToggleSetup = useCallback((setupId: string) => {
    setDraft((current) => ({ ...current, enabledSetupTypes: toggled(current.enabledSetupTypes, setupId) }));
  }, []);

  const handleToggleAll = useCallback(() => {
    setDraft((current) => {
      const areAllEnabled = availableSetups.every(({ id }) => current.enabledSetupTypes.includes(id));
      return { ...current, enabledSetupTypes: areAllEnabled ? [] : availableSetups.map(({ id }) => id) };
    });
  }, [availableSetups]);

  const isComplete = name.trim().length > 0 && enabledSetupTypes.length > 0;

  const handleSubmit = async (): Promise<void> => {
    if (isEditing && !isComplete) return;

    const editorState = { ...draft, configOverrides };
    if (profile) {
      await updateProfile(profile.id, buildUpdateInput(editorState));
      await updateConfluence(profile.id, confluenceConditions);
    } else {
      const created = await createProfile(buildCreateInput(editorState));
      if (confluenceConditions.length > 0) await updateConfluence(created.id, confluenceConditions);
    }

    onClose();
  };

  const isSubmitting = isCreatingProfile || isUpdatingProfile || isUpdatingConfluence;

  return {
    draft,
    changeDraft,
    overrideActions,
    availableSetups,
    isLoadingSetups,
    areAllSetupsEnabled: availableSetups.length > 0 && availableSetups.every(({ id }) => enabledSetupTypes.includes(id)),
    handleToggleSetup,
    handleToggleAll,
    isEditing,
    isSubmitting,
    canSubmit: !isSubmitting && (isEditing ? isComplete : confluenceConditions.length > 0),
    handleSubmit,
  };
};
