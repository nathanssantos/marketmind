import { Badge, CreateActionButton, EmptyState, FormSection, LoadingSpinner } from '@renderer/components/ui';
import { Flex, Grid, Stack, Text } from '@chakra-ui/react';
import type { TradingProfile } from '@marketmind/types';
import { useTradingProfiles } from '@renderer/hooks/useTradingProfiles';
import { useDisclosure } from '@renderer/hooks';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuUpload } from 'react-icons/lu';
import { ImportProfileDialog } from './ImportProfileDialog';
import { ProfileCard } from './ProfileCard';
import { ProfileEditorDialog } from './ProfileEditorDialog';

export const TradingProfilesManager = (): ReactElement => {
  const { t } = useTranslation();
  const {
    profiles,
    isLoadingProfiles,
    deleteProfile,
    duplicateProfile,
    isDeletingProfile,
  } = useTradingProfiles();

  const createDialog = useDisclosure();
  const importDialog = useDisclosure();
  const [editingProfile, setEditingProfile] = useState<TradingProfile | null>(null);

  const handleDuplicate = async (profile: TradingProfile) => {
    const newName = `${profile.name} (${t('common.copy')})`;
    await duplicateProfile(profile.id, newName);
  };

  return (
    <Stack gap={4}>
      <FormSection
        title={
          <Flex align="center" gap={2}>
            <Text as="span">{t('tradingProfiles.title')}</Text>
            {profiles.length > 0 && (
              <Badge size="sm" colorPalette="blue">
                {profiles.length}
              </Badge>
            )}
          </Flex>
        }
        description={t('tradingProfiles.description')}
        action={
          <Flex gap={2}>
            <CreateActionButton
              icon={<LuUpload />}
              label={t('tradingProfiles.import.openImport')}
              onClick={importDialog.open}
              data-testid="profile-import-trigger"
            />
            <CreateActionButton
              label={t('tradingProfiles.create')}
              onClick={createDialog.open}
              data-testid="profile-create-trigger"
            />
          </Flex>
        }
      />

      {isLoadingProfiles && <LoadingSpinner />}

      {!isLoadingProfiles && profiles.length === 0 && (
        <EmptyState
          dashed
          title={t('tradingProfiles.empty')}
          action={{ label: t('tradingProfiles.createFirst'), onClick: createDialog.open }}
        />
      )}

      {!isLoadingProfiles && profiles.length > 0 && (
        <Grid templateColumns="repeat(auto-fill, minmax(300px, 1fr))" gap={4}>
          {profiles.map((profile) => (
            <ProfileCard
              key={profile.id}
              profile={profile}
              onEdit={() => setEditingProfile(profile)}
              onDelete={() => { void deleteProfile(profile.id); }}
              onDuplicate={() => { void handleDuplicate(profile); }}
              isDeleting={isDeletingProfile}
            />
          ))}
        </Grid>
      )}

      <ProfileEditorDialog
        isOpen={createDialog.isOpen}
        onClose={createDialog.close}
        profile={null}
      />

      <ProfileEditorDialog
        isOpen={editingProfile !== null}
        onClose={() => setEditingProfile(null)}
        profile={editingProfile}
      />

      <ImportProfileDialog
        isOpen={importDialog.isOpen}
        onClose={importDialog.close}
      />
    </Stack>
  );
};
