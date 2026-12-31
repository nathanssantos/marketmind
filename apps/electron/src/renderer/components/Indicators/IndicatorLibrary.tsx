import { Flex, HStack, Stack, Text } from '@chakra-ui/react';
import type { UserIndicator } from '@marketmind/trading-core';
import { INDICATOR_CATALOG } from '@marketmind/trading-core';
import { Badge, Button, ConfirmationDialog, EmptyState, FormSection } from '@renderer/components/ui';
import { useUserIndicators } from '@renderer/hooks';
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuPencil, LuPlus, LuRotateCcw, LuTrash2 } from 'react-icons/lu';
import { RowAction } from '../Layout/RowAction';
import { groupIndicators } from './indicatorCategories';
import { UserIndicatorDialogs, type UserIndicatorDialog } from './UserIndicatorDialogs';

const isPresent = (value: unknown): boolean => value !== undefined && value !== null;

const formatParamsSummary = (indicator: UserIndicator): string => {
  const def = INDICATOR_CATALOG[indicator.catalogType];
  if (!def) return '';
  return def.params
    .filter(({ key, cosmetic }) => !cosmetic && isPresent(indicator.params[key]))
    .map(({ key }) => `${key}=${String(indicator.params[key])}`)
    .join(' · ');
};

export const IndicatorLibrary = (): ReactElement => {
  const { t } = useTranslation();
  const { indicators, isLoading, duplicate, reset } = useUserIndicators();

  const [dialog, setDialog] = useState<UserIndicatorDialog | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const groups = useMemo(() => groupIndicators(indicators), [indicators]);

  const handleDuplicate = useCallback(
    (id: string) => {
      void duplicate.mutateAsync({ id });
    },
    [duplicate],
  );

  const handleConfirmReset = useCallback(async () => {
    await reset.mutateAsync();
    setConfirmReset(false);
  }, [reset]);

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
              onClick={() => setConfirmReset(true)}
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
            {group.items.map((ui) => {
              const summary = formatParamsSummary(ui);
              return (
                <Flex
                  key={ui.id}
                  align="center"
                  justify="space-between"
                  px={3}
                  py={2}
                  borderWidth="1px"
                  borderColor="border.subtle"
                  rounded="md"
                  gap={3}
                >
                  <Stack gap={0.5} flex={1} minW={0}>
                    <HStack gap={2}>
                      <Text fontSize="sm" fontWeight="medium" truncate>
                        {ui.label}
                      </Text>
                      {ui.isCustom && (
                        <Badge size="xs" colorPalette="purple">
                          {t('settings.indicators.custom')}
                        </Badge>
                      )}
                    </HStack>
                    {summary && (
                      <Text fontSize="xs" color="fg.muted" truncate>
                        {summary}
                      </Text>
                    )}
                  </Stack>
                  <HStack gap={1}>
                    <RowAction label={t('common.edit')} icon={<LuPencil />} onClick={() => setDialog({ kind: 'edit', indicator: ui })} />
                    <RowAction label={t('settings.indicators.duplicate')} icon={<LuCopy />} onClick={() => handleDuplicate(ui.id)} isDisabled={duplicate.isPending} />
                    <RowAction label={t('common.delete')} icon={<LuTrash2 />} onClick={() => setDialog({ kind: 'delete', indicator: ui })} isDestructive />
                  </HStack>
                </Flex>
              );
            })}
          </Stack>
        </FormSection>
      ))}

      <UserIndicatorDialogs dialog={dialog} onClose={() => setDialog(null)} />

      <ConfirmationDialog
        isOpen={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => { void handleConfirmReset(); }}
        title={t('settings.indicators.resetTitle')}
        description={t('settings.indicators.resetDescription')}
        isDestructive
        isLoading={reset.isPending}
      />
    </Stack>
  );
};
