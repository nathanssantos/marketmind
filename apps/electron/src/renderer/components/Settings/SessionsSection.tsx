import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import { Badge, Button, EmptyState, FormSection, LoadingSpinner } from '@renderer/components/ui';
import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { useToast } from '@renderer/hooks/useToast';
import type { RouterOutputs } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuLogOut } from 'react-icons/lu';

type Session = RouterOutputs['auth']['listSessions'][number];

interface SessionRowProps {
  session: Session;
  onRevoke: () => void;
  isRevoking: boolean;
}

const SessionRow = ({ session, onRevoke, isRevoking }: SessionRowProps): ReactElement => {
  const { t, i18n } = useTranslation();
  const createdAt = new Date(session.createdAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Flex
      px={2.5}
      py={2}
      borderWidth="1px"
      borderColor="border"
      borderRadius="md"
      align="flex-start"
      justify="space-between"
      gap={3}
      data-testid={`security-session-${session.id}`}
    >
      <Box flex={1} minW={0}>
        <Flex gap={2} mb={0.5} align="flex-start" wrap="wrap">
          <Text fontSize="xs" fontWeight="medium" wordBreak="break-all" lineHeight="short">
            {session.userAgent ?? t('settings.security.sessions.unknownAgent')}
          </Text>
          {session.isCurrent && (
            <Badge colorPalette="green" size="sm" px={1.5} flexShrink={0}>
              {t('settings.security.sessions.current')}
            </Badge>
          )}
        </Flex>
        <Text fontSize="2xs" color="fg.muted">
          {session.ip ?? t('settings.security.sessions.unknownIp')} · {t('settings.security.sessions.createdAt', { date: createdAt })}
        </Text>
      </Box>
      {!session.isCurrent && (
        <Button
          size="xs"
          variant="outline"
          colorPalette="red"
          onClick={onRevoke}
          loading={isRevoking}
          data-testid={`security-session-revoke-${session.id}`}
        >
          {t('settings.security.sessions.revoke')}
        </Button>
      )}
    </Flex>
  );
};

export const SessionsSection = (): ReactElement => {
  const { t } = useTranslation();
  const { success: toastSuccess } = useToast();
  const report = useReportedAction();
  const utils = trpc.useUtils();

  const { data, isLoading } = trpc.auth.listSessions.useQuery();
  const sessions = data ?? [];
  const reloadSessions = { onSuccess: () => utils.auth.listSessions.invalidate() };
  const revokeSession = trpc.auth.revokeSession.useMutation(reloadSessions);
  const revokeAllOthers = trpc.auth.revokeAllOtherSessions.useMutation(reloadSessions);

  const revokeOne = async (sessionId: string): Promise<void> => {
    await revokeSession.mutateAsync({ sessionId });
    toastSuccess(t('settings.security.sessions.revokeSuccess'));
  };

  const revokeOthers = async (): Promise<void> => {
    await revokeAllOthers.mutateAsync();
    toastSuccess(t('settings.security.sessions.revokeAllSuccess'));
  };

  const renderSessions = (): ReactElement => {
    if (isLoading) return <LoadingSpinner />;
    if (sessions.length === 0) return <EmptyState title={t('settings.security.sessions.empty')} />;

    return (
      <Stack gap={1.5}>
        {sessions.map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            onRevoke={() => { void report(() => revokeOne(session.id), t('settings.security.sessions.revokeFailed')); }}
            isRevoking={revokeSession.isPending}
          />
        ))}
      </Stack>
    );
  };

  return (
    <FormSection
      title={t('settings.security.sessions.title')}
      description={t('settings.security.sessions.description')}
      action={
        sessions.length > 1 ? (
          <Button
            size="xs"
            variant="outline"
            colorPalette="red"
            onClick={() => { void report(revokeOthers, t('settings.security.sessions.revokeFailed')); }}
            loading={revokeAllOthers.isPending}
            data-testid="security-revoke-all-others"
          >
            <LuLogOut />
            {t('settings.security.sessions.revokeAll')}
          </Button>
        ) : null
      }
    >
      {renderSessions()}
    </FormSection>
  );
};
