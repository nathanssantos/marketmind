import { HStack } from '@chakra-ui/react';
import { Button, Field, Input } from '@renderer/components/ui';
import { useBackendAuth } from '@renderer/hooks/useBackendAuth';
import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCheck } from 'react-icons/lu';

const SAVED_NOTICE_MS = 2000;

export const DisplayNameField = (): ReactElement => {
  const { t } = useTranslation();
  const { currentUser, updateProfile, isUpdatingProfile } = useBackendAuth();
  const report = useReportedAction();
  const [name, setName] = useState(currentUser?.name ?? '');
  const [isJustSaved, setIsJustSaved] = useState(false);

  useEffect(() => {
    if (currentUser?.name !== undefined) setName(currentUser.name ?? '');
  }, [currentUser?.name]);

  const save = (): Promise<void> => report(async () => {
    await updateProfile({ name: name.trim() });
    setIsJustSaved(true);
    setTimeout(() => setIsJustSaved(false), SAVED_NOTICE_MS);
  }, t('settings.account.errors.saveFailed'));

  return (
    <Field label={t('settings.account.profile.name')}>
      <HStack gap={2}>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('settings.account.profile.namePlaceholder')}
          maxLength={255}
          size="sm"
          flex={1}
          data-testid="account-name-input"
        />
        <Button
          size="sm"
          onClick={() => { void save(); }}
          loading={isUpdatingProfile}
          colorPalette={isJustSaved ? 'green' : 'blue'}
          data-testid="account-name-save-button"
        >
          {isJustSaved ? <><LuCheck /> {t('settings.account.saved')}</> : t('common.save')}
        </Button>
      </HStack>
    </Field>
  );
};
