import { Badge, CollapsibleSection, Input, LoadingSpinner, Switch } from '@renderer/components/ui';
import { Box, Flex, SimpleGrid, Stack, Text } from '@chakra-ui/react';
import { memo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useActiveWallet } from '../../hooks/useActiveWallet';
import { TestedTimeframesBadge } from './TestedTimeframesBadge';
import { useSetupToggles, type SetupOption } from './useSetupToggles';

const LONGEST_LIST_WITHOUT_SEARCH = 8;

const matchingSetups = (setups: SetupOption[], search: string): SetupOption[] => {
  if (!search.trim()) return setups;
  const wanted = search.toLowerCase();
  return setups.filter(({ id, name }) => name.toLowerCase().includes(wanted) || id.toLowerCase().includes(wanted));
};

const CenteredNote = ({ text }: { text: string }): ReactElement => (
  <Box p={4} textAlign="center">
    <Text fontSize="sm" color="fg.muted">
      {text}
    </Text>
  </Box>
);

const WalletSetupToggles = ({ walletId }: { walletId: string }): ReactElement => {
  const { t } = useTranslation();
  const { setups, isEnabled, enabledCount, areAllEnabled, toggle, toggleAll, isLoading, isSaving } = useSetupToggles(walletId);
  const [search, setSearch] = useState('');
  const shownSetups = matchingSetups(setups, search);

  return (
    <CollapsibleSection
      title={t('setupConfig.enabledSetups')}
      description={t('setupConfig.enabledSetupsDescription')}
      defaultOpen={false}
      size="lg"
      badge={
        <Badge colorPalette={enabledCount === setups.length ? 'green' : 'gray'} size="sm">
          {enabledCount}/{setups.length}
        </Badge>
      }
    >
      <Stack gap={3}>
        <Switch checked={areAllEnabled} onCheckedChange={toggleAll} disabled={isSaving}>
          <Text fontWeight="semibold" fontSize="sm">
            {t('setupConfig.toggleAll')}
          </Text>
        </Switch>

        {setups.length > LONGEST_LIST_WITHOUT_SEARCH && (
          <Input
            placeholder={t('common.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            size="sm"
          />
        )}

        {isLoading && (
          <Box p={4}>
            <LoadingSpinner />
          </Box>
        )}

        {!isLoading && shownSetups.length === 0 && (
          <CenteredNote text={search ? t('common.noResults') : t('setupConfig.noStrategiesAvailable')} />
        )}

        {!isLoading && shownSetups.length > 0 && (
          <SimpleGrid columns={{ base: 1, md: 2 }} gap={1}>
            {shownSetups.map(({ id, name, testedTimeframes }) => (
              <Box
                key={id}
                px={2}
                py={1}
                borderRadius="md"
                _hover={{ bg: 'bg.muted' }}
              >
                <Switch checked={isEnabled(id)} onCheckedChange={() => toggle(id)} disabled={isSaving}>
                  <Flex align="center" gap={2}>
                    <Text fontSize="sm">{name}</Text>
                    <TestedTimeframesBadge timeframes={testedTimeframes} />
                  </Flex>
                </Switch>
              </Box>
            ))}
          </SimpleGrid>
        )}
      </Stack>
    </CollapsibleSection>
  );
};

export const SetupToggleSection = memo(() => {
  const { t } = useTranslation();
  const { activeWallet } = useActiveWallet();

  if (!activeWallet?.id) return <CenteredNote text={t('tradingProfiles.noWallet')} />;
  return <WalletSetupToggles walletId={activeWallet.id} />;
});

SetupToggleSection.displayName = 'SetupToggleSection';
