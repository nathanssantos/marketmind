import type { ConfluenceConditionDto, UpdateTradingProfileInput } from '@marketmind/types';
import { useCallback } from 'react';
import type { RouterOutputs, SendMutation } from '../services/trpc';
import { trpc } from '../utils/trpc';

type ProfileOutputs = RouterOutputs['tradingProfiles'];

export interface TradingProfiles {
  profiles: ProfileOutputs['list'];
  isLoadingProfiles: boolean;
  createProfile: SendMutation<'tradingProfiles', 'create'>;
  updateProfile: (id: string, data: UpdateTradingProfileInput) => Promise<ProfileOutputs['update']>;
  updateConfluence: (id: string, confluenceConditions: ConfluenceConditionDto[]) => Promise<ProfileOutputs['updateConfluence']>;
  deleteProfile: (id: string) => Promise<ProfileOutputs['delete']>;
  duplicateProfile: (id: string, newName: string) => Promise<ProfileOutputs['duplicate']>;
  assignToWatcher: (watcherId: string, profileId: string | null) => Promise<ProfileOutputs['assignToWatcher']>;
  getProfileById: (id: string) => ProfileOutputs['list'][number] | undefined;
  isCreatingProfile: boolean;
  isUpdatingProfile: boolean;
  isUpdatingConfluence: boolean;
  isDeletingProfile: boolean;
}

export const useTradingProfiles = (): TradingProfiles => {
  const utils = trpc.useUtils();
  const { data: profiles, isLoading: isLoadingProfiles } = trpc.tradingProfiles.list.useQuery();

  const refreshProfiles = (): void => {
    void utils.tradingProfiles.list.invalidate();
  };

  const { mutateAsync: createProfile, isPending: isCreatingProfile } =
    trpc.tradingProfiles.create.useMutation({ onSuccess: refreshProfiles });
  const { mutateAsync: sendUpdate, isPending: isUpdatingProfile } =
    trpc.tradingProfiles.update.useMutation({ onSuccess: refreshProfiles });
  const { mutateAsync: sendConfluence, isPending: isUpdatingConfluence } =
    trpc.tradingProfiles.updateConfluence.useMutation({ onSuccess: refreshProfiles });
  const { mutateAsync: sendDelete, isPending: isDeletingProfile } =
    trpc.tradingProfiles.delete.useMutation({ onSuccess: refreshProfiles });
  const { mutateAsync: sendDuplicate } = trpc.tradingProfiles.duplicate.useMutation({ onSuccess: refreshProfiles });
  const { mutateAsync: sendAssignment } = trpc.tradingProfiles.assignToWatcher.useMutation({
    onSuccess: () => {
      refreshProfiles();
      void utils.autoTrading.getWatcherStatus.invalidate();
    },
  });

  return {
    profiles: profiles ?? [],
    isLoadingProfiles,
    createProfile,
    updateProfile: useCallback((id, data) => sendUpdate({ id, ...data }), [sendUpdate]),
    updateConfluence: useCallback(
      (id, confluenceConditions) => sendConfluence({ id, confluenceConditions }),
      [sendConfluence],
    ),
    deleteProfile: useCallback((id) => sendDelete({ id }), [sendDelete]),
    duplicateProfile: useCallback((id, newName) => sendDuplicate({ id, newName }), [sendDuplicate]),
    assignToWatcher: useCallback((watcherId, profileId) => sendAssignment({ watcherId, profileId }), [sendAssignment]),
    getProfileById: useCallback((id) => profiles?.find((profile) => profile.id === id), [profiles]),
    isCreatingProfile,
    isUpdatingProfile,
    isUpdatingConfluence,
    isDeletingProfile,
  };
};
