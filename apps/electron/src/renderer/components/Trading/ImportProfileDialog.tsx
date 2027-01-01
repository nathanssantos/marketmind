import { Box, Stack } from '@chakra-ui/react';
import {
  Callout,
  DialogShell,
  Field,
  Input,
  Textarea,
} from '@renderer/components/ui';
import type { DialogControlProps } from '@marketmind/types';
import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { trpc } from '@renderer/utils/trpc';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { parseImportedProfile } from './importedProfile';
import { SetupBadges } from './SetupBadges';

const SETUPS_PREVIEWED = 6;

const ImportPreview = ({ setups }: { setups: string[] }): ReactElement => {
  const { t } = useTranslation();

  return (
    <Callout tone="success" title={t('tradingProfiles.import.preview')} compact>
      <Stack gap={1.5} mt={1}>
        <Box fontSize="2xs">
          {t('tradingProfiles.import.strategiesCount', { count: setups.length })}
        </Box>
        <SetupBadges setups={setups} limit={SETUPS_PREVIEWED} size="xs" />
      </Stack>
    </Callout>
  );
};

export const ImportProfileDialog = ({ isOpen, onClose }: DialogControlProps): ReactElement => {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const report = useReportedAction();

  const [json, setJson] = useState('');
  const [profileName, setProfileName] = useState('');
  const importedProfile = parseImportedProfile(json);
  const parseError = json.trim() && !importedProfile ? t('tradingProfiles.import.invalidJson') : '';

  const close = (): void => {
    setJson('');
    setProfileName('');
    onClose();
  };

  const importMutation = trpc.tradingProfiles.importFromBacktest.useMutation({
    onSuccess: () => {
      void utils.tradingProfiles.list.invalidate();
      close();
    },
  });

  const changeJson = (value: string): void => {
    setJson(value);
    setProfileName((typed) => typed || (parseImportedProfile(value)?.name ?? ''));
  };

  const importProfile = (): void => {
    const name = profileName.trim();
    if (!importedProfile || !name) return;
    void report(async () => {
      await importMutation.mutateAsync({ ...importedProfile, name });
    }, t('tradingProfiles.import.importFailed'));
  };

  return (
    <DialogShell
      isOpen={isOpen}
      onClose={close}
      size="lg"
      title={t('tradingProfiles.import.title')}
      description={t('tradingProfiles.import.description')}
      onSubmit={importProfile}
      submitLabel={t('tradingProfiles.import.importButton')}
      submitDisabled={!importedProfile || !profileName.trim()}
      isLoading={importMutation.isPending}
    >
      <Stack gap={3}>
        <Field label={t('tradingProfiles.import.nameLabel')}>
          <Input
            size="xs"
            value={profileName}
            onChange={(e) => setProfileName(e.target.value)}
            placeholder={t('tradingProfiles.import.namePlaceholder')}
          />
        </Field>

        <Field
          label={t('tradingProfiles.import.pasteJson')}
          invalid={!!parseError}
          errorText={parseError}
        >
          <Textarea
            value={json}
            onChange={(e) => changeJson(e.target.value)}
            rows={8}
            fontFamily="mono"
            fontSize="xs"
            px={3}
            py={2}
          />
        </Field>

        {importedProfile && <ImportPreview setups={importedProfile.enabledSetupTypes} />}
      </Stack>
    </DialogShell>
  );
};
