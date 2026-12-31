import { Button, ConfirmationDialog, FormSection } from '@renderer/components/ui';
import { formatByteSize } from '@renderer/utils/byteSize';
import { trpc } from '@renderer/utils/trpc';
import { HStack, Text } from '@chakra-ui/react';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuTrash2 } from 'react-icons/lu';

export const KlineStorageSection = (): ReactElement => {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const [isConfirming, setIsConfirming] = useState(false);
  const { data: dbSize, refetch: refetchDbSize } = trpc.kline.getDbSize.useQuery();

  const clearKlinesMutation = trpc.kline.clearKlines.useMutation({
    onSuccess: () => {
      setIsConfirming(false);
      void refetchDbSize();
      void utils.kline.getMaintenanceStatus.refetch();
    },
  });

  return (
    <>
      <FormSection
        title={t('settings.data.storage.title')}
        description={t('settings.data.storage.description')}
      >
        <HStack gap={3} flexWrap="wrap" align="center">
          {dbSize && (
            <Text fontSize="xs">{t('settings.data.storage.size', { size: formatByteSize(dbSize.bytes) })}</Text>
          )}
          <Button variant="outline" size="sm" colorPalette="red" onClick={() => setIsConfirming(true)} data-testid="data-clear-storage">
            <LuTrash2 />
            {t('settings.data.storage.clearAll')}
          </Button>
        </HStack>
      </FormSection>

      <ConfirmationDialog
        isOpen={isConfirming}
        onClose={() => setIsConfirming(false)}
        onConfirm={() => clearKlinesMutation.mutate()}
        title={t('settings.data.storage.confirmTitle')}
        description={t('settings.data.storage.confirmDescription')}
        confirmLabel={t('settings.data.storage.confirmButton')}
        colorPalette="red"
        isDestructive
        isLoading={clearKlinesMutation.isPending}
      />
    </>
  );
};
