import { trpc } from '../utils/trpc';

interface AvatarImage {
  avatarSrc: string | null;
  refetchAvatar: () => Promise<unknown>;
}

export const useAvatarImage = (hasAvatar: boolean | undefined): AvatarImage => {
  const { data, refetch } = trpc.auth.getAvatar.useQuery(undefined, { enabled: !!hasAvatar });

  return {
    avatarSrc: data ? `data:${data.mimeType};base64,${data.data}` : null,
    refetchAvatar: refetch,
  };
};
