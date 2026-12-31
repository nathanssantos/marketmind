import { Flex } from '@chakra-ui/react';
import { BetaBadge, DialogShell } from '@renderer/components/ui';
import type { DialogControlProps } from '@marketmind/types';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { CustomSymbolsTab } from './CustomSymbolsTab';

type CustomSymbolsDialogProps = DialogControlProps;

export const CustomSymbolsDialog = memo(({ isOpen, onClose }: CustomSymbolsDialogProps) => {
  const { t } = useTranslation();
  return (
    <DialogShell
      isOpen={isOpen}
      onClose={onClose}
      size="xl"
      title={
        <Flex align="center" gap={2}>
          <span>{t('customSymbols.title')}</span>
          <BetaBadge />
        </Flex>
      }
      description={t('customSymbols.dialogDescription')}
      hideFooter
    >
      <CustomSymbolsTab />
    </DialogShell>
  );
});

CustomSymbolsDialog.displayName = 'CustomSymbolsDialog';
