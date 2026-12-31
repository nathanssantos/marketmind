import { Box, HStack, Text } from '@chakra-ui/react';
import type { TradingProfile } from '@marketmind/types';
import { Callout, Checkbox, Field, Select } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { AddWatcherFormControls } from './useAddWatcherForm';

interface WatcherProfileChoiceProps extends Pick<AddWatcherFormControls, 'form' | 'change'> {
  profiles: TradingProfile[];
}

export const WatcherProfileChoice = ({ form, change, profiles }: WatcherProfileChoiceProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box>
      <HStack mb={2}>
        <Checkbox checked={form.usesWalletDefault} onCheckedChange={(usesWalletDefault) => change({ usesWalletDefault })} />
        <Text fontSize="xs">{t('tradingProfiles.watchers.useWalletDefault')}</Text>
      </HStack>

      {!form.usesWalletDefault && (
        <Field label={t('tradingProfiles.watchers.profile')}>
          <Select
            value={form.profileId ?? ''}
            onChange={(profileId) => change({ profileId: profileId || null })}
            options={[
              { value: '', label: t('tradingProfiles.watchers.selectProfile') },
              ...profiles.map(({ id, name, isDefault }) => ({
                value: id,
                label: isDefault ? `${name} (${t('common.default')})` : name,
              })),
            ]}
            size="sm"
          />
        </Field>
      )}

      {!form.usesWalletDefault && profiles.length === 0 && (
        <Box mt={2}>
          <Callout tone="warning" compact>
            {t('tradingProfiles.watchers.noProfiles')}
          </Callout>
        </Box>
      )}
    </Box>
  );
};
