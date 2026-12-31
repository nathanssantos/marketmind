import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import { MM } from '@marketmind/tokens';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@marketmind/ui';
import { CloseButton } from '@marketmind/ui';
import {
  DialogBackdrop,
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPositioner,
  DialogRoot,
  DialogTitle,
} from '@marketmind/ui';

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | 'full';

export interface DialogShellProps {
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  headerAction?: ReactNode;
  size?: DialogSize;
  footer?: ReactNode;
  isLoading?: boolean;
  onSubmit?: () => void;
  submitLabel?: string;
  submitColorPalette?: string;
  submitDisabled?: boolean;
  hideFooter?: boolean;
  hideCloseButton?: boolean;
  bodyPadding?: number | string;
  contentMaxH?: string;
  bodyFill?: boolean;
  children: ReactNode;
}

export const DialogShell = ({
  isOpen,
  onClose,
  title,
  description,
  headerAction,
  size = 'md',
  footer,
  isLoading = false,
  onSubmit,
  submitLabel,
  submitColorPalette = 'blue',
  submitDisabled = false,
  hideFooter = false,
  hideCloseButton = false,
  bodyPadding = MM.dialog.bodyPadding,
  contentMaxH,
  bodyFill = false,
  children,
}: DialogShellProps) => {
  const { t } = useTranslation();

  const handleOpenChange = (e: { open: boolean }) => {
    if (!e.open && !isLoading) onClose();
  };

  const sizeProps = MM.dialog.size[size];

  const defaultFooter = onSubmit && (
    <>
      <Button
        size="2xs"
        variant="ghost"
        onClick={onClose}
        disabled={isLoading}
        px={3}
      >
        {t('common.cancel')}
      </Button>
      <Button
        size="2xs"
        colorPalette={submitColorPalette}
        onClick={onSubmit}
        disabled={submitDisabled || isLoading}
        loading={isLoading}
        px={3}
      >
        {submitLabel ?? t('common.save')}
      </Button>
    </>
  );

  return (
    <DialogRoot open={isOpen} onOpenChange={handleOpenChange}>
      <DialogBackdrop />
      <DialogPositioner>
        <DialogContent
          maxW={sizeProps.maxW}
          w={'w' in sizeProps ? sizeProps.w : undefined}
          maxH={contentMaxH ?? '90vh'}
          h={bodyFill ? (contentMaxH ?? '90vh') : undefined}
        >
          <DialogHeader
            px={MM.dialog.headerPadding.x}
            pt={MM.dialog.headerPadding.top}
            pb={MM.dialog.headerPadding.bottom}
          >
            <Flex align="flex-start" justify="space-between" gap={3}>
              <Box flex={1} minW={0}>
                <DialogTitle
                  fontSize={MM.typography.dialogTitle.fontSize}
                  fontWeight={MM.typography.dialogTitle.fontWeight}
                  lineHeight={MM.typography.dialogTitle.lineHeight}
                >
                  {title}
                </DialogTitle>
                {description !== undefined && (
                  <Text
                    fontSize={MM.typography.dialogDescription.fontSize}
                    color={MM.typography.dialogDescription.color}
                    lineHeight={MM.typography.dialogDescription.lineHeight}
                    mt={0.5}
                  >
                    {description}
                  </Text>
                )}
              </Box>
              {headerAction !== undefined && (
                <Box flexShrink={0}>{headerAction}</Box>
              )}
            </Flex>
          </DialogHeader>

          {!hideCloseButton && (
            <DialogCloseTrigger asChild>
              <CloseButton size="sm" />
            </DialogCloseTrigger>
          )}

          {bodyFill ? (
            <DialogBody p={bodyPadding} display="flex" flexDirection="column" overflow="hidden" minH={0}>
              {children}
            </DialogBody>
          ) : (
            <DialogBody p={bodyPadding} overflowY="auto">
              <Stack gap={MM.dialog.sectionGap}>{children}</Stack>
            </DialogBody>
          )}

          {!hideFooter && (
            <DialogFooter
              px={MM.dialog.footerPadding.x}
              py={MM.dialog.footerPadding.y}
              borderTop="1px solid"
              borderColor="border"
              gap={2}
            >
              {footer ?? defaultFooter}
            </DialogFooter>
          )}
        </DialogContent>
      </DialogPositioner>
    </DialogRoot>
  );
};
