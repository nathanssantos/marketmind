import { HStack, Stack } from '@chakra-ui/react';
import { Button, ConfirmationDialog, EmptyState, FormSection } from '@renderer/components/ui';
import { useUserIndicators } from '@renderer/hooks';
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus, LuRotateCcw } from 'react-icons/lu';
import { IndicatorRow } from './IndicatorRow';
import { groupIndicators } from './indicatorCategories';
import { UserIndicatorDialogs, type UserIndicatorDialog } from './UserIndicatorDialogs';

export const IndicatorLibrary = (): ReactElement => {
  const { t } = useTranslation();
  const { indicators, isLoading, duplicate, reset } = useUserIndicators();
  const [dialog, setDialog] = useState<UserIndicatorDialog | null>(null);
  const [isConfirmingReset, setIsConfirmingReset] = useState(false);
  const groups = useMemo(() => groupIndicators(indicators), [indicators]);

  const confirmReset = async (): Promise<void> => {
    await reset.mutateAsync();
    setIsConfirmingReset(false);
  };

  return (
    <Stack gap={5}>
      <FormSection
        title={t('settings.indicators.title')}
        description={t('settings.indicators.count', { count: indicators.length })}
        action={
          <HStack gap={2}>
            <Button
              size="2xs"
              variant="outline"
              onClick={() => setIsConfirmingReset(true)}
              disabled={isLoading || reset.isPending}
            >
              <LuRotateCcw />
              {t('settings.indicators.reset')}
            </Button>
            <Button
              size="2xs"
              variant="outline"
              color="fg.muted"
              onClick={() => setDialog({ kind: 'create' })}
              disabled={isLoading}
            >
              <LuPlus />
              {t('settings.indicators.new')}
            </Button>
          </HStack>
        }
      />

      {groups.length === 0 && !isLoading && (
        <EmptyState
          title={t('settings.indicators.emptyTitle')}
          description={t('settings.indicators.emptyDescription')}
        />
      )}

      {groups.map((group) => (
        <FormSection key={group.category} title={t(group.titleKey)}>
          <Stack gap={1}>
            {group.items.map((indicator) => (
              <IndicatorRow
                key={indicator.id}
                indicator={indicator}
                isDuplicating={duplicate.isPending}
                onEdit={() => setDialog({ kind: 'edit', indicator })}
                onDuplicate={() => { void duplicate.mutateAsync({ id: indicator.id }); }}
                onDelete={() => setDialog({ kind: 'delete', indicator })}
              />
            ))}
          </Stack>
        </FormSection>
      ))}

      <UserIndicatorDialogs dialog={dialog} onClose={() => setDialog(null)} />

      <ConfirmationDialog
        isOpen={isConfirmingReset}
        onClose={() => setIsConfirmingReset(false)}
        onConfirm={() => { void confirmReset(); }}
        title={t('settings.indicators.resetTitle')}
        description={t('settings.indicators.resetDescription')}
        isDestructive
        isLoading={reset.isPending}
      />
    </Stack>
  );
};
