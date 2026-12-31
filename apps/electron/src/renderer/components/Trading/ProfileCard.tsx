import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import type { TradingProfile } from '@marketmind/types';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuPencil, LuStar, LuTrash2 } from 'react-icons/lu';
import { OptionsMenu } from './OptionsMenu';
import { SetupBadges } from './SetupBadges';

interface ProfileCardProps {
  profile: TradingProfile;
  onEdit: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  isDeleting?: boolean;
}

const SETUPS_SHOWN = 4;

export const ProfileCard = ({ profile, onEdit, onDelete, onDuplicate, isDeleting = false }: ProfileCardProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box
      p={4}
      bg="bg.muted"
      borderRadius="md"
      position="relative"
    >
      <Flex justify="space-between" align="flex-start" mb={3}>
        <Flex align="center" gap={2}>
          {profile.isDefault && (
            <Box color="yellow.fg" aria-label={t('tradingProfiles.defaultMarker')}>
              <LuStar size={14} />
            </Box>
          )}
          <Text fontWeight="bold" fontSize="md">
            {profile.name}
          </Text>
        </Flex>
        <OptionsMenu
          id={`profile-menu-${profile.id}`}
          label={t('tradingProfiles.options')}
          minW="180px"
          isDisabled={isDeleting}
          options={[
            { value: 'edit', label: t('common.edit'), icon: <LuPencil />, onSelect: onEdit },
            { value: 'duplicate', label: t('common.duplicate'), icon: <LuCopy />, onSelect: onDuplicate },
            {
              value: 'delete',
              label: t('common.delete'),
              icon: <LuTrash2 />,
              onSelect: onDelete,
              isDestructive: true,
              isDisabled: isDeleting,
            },
          ]}
        />
      </Flex>

      {profile.description && (
        <Text fontSize="sm" color="fg.muted" mb={3}>
          {profile.description}
        </Text>
      )}

      <Stack gap={2} fontSize="xs">
        <Box>
          <Text color="fg.muted" mb={1}>
            {t('tradingProfiles.enabledSetups')}:
          </Text>
          <SetupBadges
            setups={profile.enabledSetupTypes}
            limit={SETUPS_SHOWN}
            size="sm"
            labelOf={(setup) => t(`tradingProfiles.setups.${setup}`, setup)}
          />
        </Box>

        {(profile.maxPositionSize ?? profile.maxConcurrentPositions) && (
          <Flex gap={4} mt={1}>
            {profile.maxPositionSize && (
              <Text color="fg.muted">
                {t('tradingProfiles.maxPosition')}: {profile.maxPositionSize}%
              </Text>
            )}
            {profile.maxConcurrentPositions && (
              <Text color="fg.muted">
                {t('tradingProfiles.maxConcurrent')}: {profile.maxConcurrentPositions}
              </Text>
            )}
          </Flex>
        )}
      </Stack>
    </Box>
  );
};
