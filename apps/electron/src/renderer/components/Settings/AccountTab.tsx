import { Stack } from '@chakra-ui/react';
import { FormSection, MetaText } from '@renderer/components/ui';
import { useBackendAuth } from '@renderer/hooks/useBackendAuth';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { AvatarEditor } from './account/AvatarEditor';
import { DisplayNameField } from './account/DisplayNameField';
import { EmailSection } from './account/EmailSection';
import { accountInitials } from './account/accountInitials';

export const AccountTab = (): ReactElement => {
  const { t, i18n } = useTranslation();
  const { currentUser } = useBackendAuth();

  const memberSince = currentUser?.createdAt
    ? new Date(currentUser.createdAt).toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })
    : null;

  return (
    <Stack gap={5}>
      <FormSection
        title={t('settings.account.profile.title')}
        description={t('settings.account.profile.description')}
      >
        <AvatarEditor initials={accountInitials(currentUser?.name, currentUser?.email)} />
        <DisplayNameField />
      </FormSection>

      <EmailSection />

      {memberSince && (
        <MetaText>
          {t('settings.account.memberSince')}: {memberSince}
        </MetaText>
      )}
    </Stack>
  );
};
