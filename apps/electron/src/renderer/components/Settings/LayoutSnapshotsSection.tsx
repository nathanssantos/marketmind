import { Button, ConfirmationDialog, EmptyState, FormSection, LoadingSpinner } from '@renderer/components/ui';
import { useToast } from '@renderer/hooks/useToast';
import { hydrateLayoutStore } from '@renderer/store/layoutPersistence';
import { trpc } from '@renderer/utils/trpc';
import { Box, HStack, Stack, Text } from '@chakra-ui/react';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuHistory } from 'react-icons/lu';

const formatSnapshotAt = (date: Date | string, locale: string): string => {
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
};

export const LayoutSnapshotsSection = (): ReactElement => {
  const { t, i18n } = useTranslation();
  const { success: toastSuccess, error: toastError } = useToast();
  const utils = trpc.useUtils();

  const { data, isLoading } = trpc.layout.listSnapshots.useQuery();
  const snapshots = data ?? [];
  const [pendingId, setPendingId] = useState<number | null>(null);

  const restoreMutation = trpc.layout.restoreSnapshot.useMutation({
    onSuccess: async () => {
      await hydrateLayoutStore();
      void utils.layout.listSnapshots.invalidate();
      setPendingId(null);
      toastSuccess(t('settings.data.layouts.restored'));
    },
    onError: (err) => {
      setPendingId(null);
      toastError(t('settings.data.layouts.restoreFailed'), err.message);
    },
  });

  const renderSnapshots = (): ReactElement => {
    if (isLoading) return <LoadingSpinner />;
    if (snapshots.length === 0) return <EmptyState icon={LuHistory} title={t('settings.data.layouts.empty')} />;

    return (
      <Stack gap={1.5}>
        {snapshots.map((snap) => (
          <HStack
            key={snap.id}
            justify="space-between"
            p={2}
            borderWidth="1px"
            borderColor="border"
            borderRadius="md"
            bg="bg.muted"
          >
            <HStack gap={2}>
              <Box color="fg.muted"><LuHistory size={14} /></Box>
              <Text fontSize="xs">{formatSnapshotAt(snap.snapshotAt, i18n.language)}</Text>
            </HStack>
            <Button
              size="2xs"
              variant="outline"
              onClick={() => setPendingId(snap.id)}
              loading={restoreMutation.isPending && restoreMutation.variables.snapshotId === snap.id}
              data-testid={`layout-snapshot-restore-${snap.id}`}
            >
              {t('settings.data.layouts.restore')}
            </Button>
          </HStack>
        ))}
      </Stack>
    );
  };

  return (
    <FormSection
      title={t('settings.data.layouts.title')}
      description={t('settings.data.layouts.description')}
    >
      {renderSnapshots()}

      <ConfirmationDialog
        isOpen={pendingId !== null}
        onClose={() => setPendingId(null)}
        onConfirm={() => { if (pendingId !== null) restoreMutation.mutate({ snapshotId: pendingId }); }}
        title={t('settings.data.layouts.restoreConfirmTitle')}
        description={t('settings.data.layouts.restoreConfirmBody')}
        confirmLabel={t('settings.data.layouts.restore')}
        isLoading={restoreMutation.isPending}
      />
    </FormSection>
  );
};
