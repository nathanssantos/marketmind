import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react';
import { Button } from '@renderer/components/ui';
import { useRef, type ChangeEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuTrash2, LuUpload } from 'react-icons/lu';
import { AVATAR_COLOR_PALETTE } from '../constants';
import { AVATAR_MAX_KB, AVATAR_MIME_TYPES } from './avatarFile';
import { useAvatarEditor } from './useAvatarEditor';

interface ColorSwatchesProps {
  selected: string | null;
  onPick: (color: string) => void;
}

const ColorSwatches = ({ selected, onPick }: ColorSwatchesProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box>
      <Text fontSize="2xs" color="fg.muted" mb={1.5}>
        {t('settings.account.avatar.colorLabel')}
      </Text>
      <HStack gap={1.5} flexWrap="wrap">
        {AVATAR_COLOR_PALETTE.map((color) => (
          <button
            key={color}
            type="button"
            data-testid={`avatar-color-${color}`}
            aria-label={color}
            onClick={() => onPick(color)}
            style={{
              width: '24px',
              height: '24px',
              borderRadius: '9999px',
              background: color,
              borderWidth: '2px',
              borderStyle: 'solid',
              borderColor: selected === color ? 'currentColor' : 'transparent',
              cursor: 'pointer',
              padding: 0,
            }}
          />
        ))}
      </HStack>
    </Box>
  );
};

export const AvatarEditor = ({ initials }: { initials: string }): ReactElement => {
  const { t } = useTranslation();
  const { hasAvatar, avatarSrc, color, isUploading, isDeleting, pickColor, upload, remove } = useAvatarEditor();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadChosenFile = ({ target }: ChangeEvent<HTMLInputElement>): void => {
    const file = target.files?.[0];
    target.value = '';
    if (file) void upload(file);
  };

  return (
    <>
      <Flex gap={4} align="center" flexWrap="wrap">
        <Box
          w="64px"
          h="64px"
          borderRadius="full"
          bg={color ?? 'accent.solid'}
          color="white"
          display="flex"
          alignItems="center"
          justifyContent="center"
          fontSize="xl"
          fontWeight="bold"
          overflow="hidden"
          flexShrink={0}
          data-testid="account-avatar-preview"
        >
          {avatarSrc ? (
            <img src={avatarSrc} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            initials
          )}
        </Box>
        <Stack gap={1.5} flex={1} minW="200px">
          <HStack gap={2}>
            <Button
              size="xs"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              loading={isUploading}
              data-testid="account-avatar-upload-button"
            >
              <LuUpload />
              {t('settings.account.avatar.upload')}
            </Button>
            {hasAvatar && (
              <Button
                size="xs"
                variant="outline"
                colorPalette="red"
                onClick={() => { void remove(); }}
                loading={isDeleting}
                data-testid="account-avatar-delete-button"
              >
                <LuTrash2 />
                {t('common.delete')}
              </Button>
            )}
          </HStack>
          <Text fontSize="2xs" color="fg.muted">
            {t('settings.account.avatar.helper', { maxKb: AVATAR_MAX_KB })}
          </Text>
          <input
            ref={fileInputRef}
            type="file"
            accept={AVATAR_MIME_TYPES.join(',')}
            onChange={uploadChosenFile}
            style={{ display: 'none' }}
            data-testid="account-avatar-file-input"
          />
        </Stack>
      </Flex>

      {!hasAvatar && <ColorSwatches selected={color} onPick={(picked) => { void pickColor(picked); }} />}
    </>
  );
};
