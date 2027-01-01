import { Flex, HStack, Text, VStack } from '@chakra-ui/react';
import { Button, Callout, LoadingSpinner, Switch } from '@renderer/components/ui';
import { DEFAULT_ENABLED_SETUP_IDS, type SimpleBacktestInput } from '@marketmind/types';
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { trpc } from '../../../utils/trpc';
import type { SetField } from '../BacktestForm';
import { StrategyCard, type Strategy } from './StrategyCard';

interface StrategiesTabProps {
  state: SimpleBacktestInput;
  setField: SetField;
}

const isMeantForAnotherInterval = ({ recommendedTimeframes }: Strategy, interval: string): boolean => {
  if (!recommendedTimeframes) return false;
  const { primary, secondary = [] } = recommendedTimeframes;
  const recommended = primary ? [primary, ...secondary] : secondary;
  return recommended.length > 0 && !recommended.includes(interval);
};

export const StrategiesTab = ({ state, setField }: StrategiesTabProps): ReactElement => {
  const { t } = useTranslation();
  const [includeExperimental, setIncludeExperimental] = useState(false);

  const excludeStatuses = useMemo<('deprecated' | 'unprofitable' | 'experimental')[]>(() => {
    return includeExperimental
      ? ['deprecated', 'unprofitable']
      : ['deprecated', 'unprofitable', 'experimental'];
  }, [includeExperimental]);

  const query = trpc.setupDetection.listStrategies.useQuery({ excludeStatuses });

  const selected = useMemo<Set<string>>(() => {
    return new Set(state.setupTypes ?? [...DEFAULT_ENABLED_SETUP_IDS]);
  }, [state.setupTypes]);

  const allStrategies = query.data ?? [];

  const toggleStrategy = (id: string): void => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setField('setupTypes', Array.from(next));
  };

  const setStrategyParam = (key: string, value: number | undefined): void => {
    const others = Object.entries(state.strategyParams ?? {}).filter(([name]) => name !== key);
    const next = Object.fromEntries(value === undefined || Number.isNaN(value) ? others : [...others, [key, value]]);
    setField('strategyParams', Object.keys(next).length > 0 ? next : undefined);
  };

  const selectAll = (): void => {
    setField('setupTypes', allStrategies.map((s) => s.id));
  };

  const selectDefaults = (): void => {
    setField('setupTypes', [...DEFAULT_ENABLED_SETUP_IDS]);
  };

  const deselectAll = (): void => {
    setField('setupTypes', []);
  };

  const selectedStrategies = allStrategies.filter(({ id }) => selected.has(id));
  const isIntervalUnsuited = selectedStrategies.length > 0
    && selectedStrategies.every((strategy) => isMeantForAnotherInterval(strategy, state.interval));

  return (
    <VStack align="stretch" gap={3}>
      <HStack justify="space-between">
        <HStack gap={2}>
          <Button size="2xs" variant="outline" onClick={selectAll}>{t('backtest.strategies.selectAll')}</Button>
          <Button size="2xs" variant="outline" onClick={selectDefaults}>{t('backtest.strategies.selectDefaults')}</Button>
          <Button size="2xs" variant="ghost" onClick={deselectAll}>{t('backtest.strategies.deselectAll')}</Button>
        </HStack>
        <HStack gap={2}>
          <Text fontSize="xs" color="fg.muted">{t('backtest.strategies.showExperimental')}</Text>
          <Switch
            checked={includeExperimental}
            onCheckedChange={setIncludeExperimental}
          />
        </HStack>
      </HStack>

      {isIntervalUnsuited && (
        <Callout
          tone="warning"
          compact
          title={t('backtest.strategies.intervalMismatchTitle')}
        >
          {t('backtest.strategies.intervalMismatchBody', { interval: state.interval })}
        </Callout>
      )}

      {query.isLoading && <Flex justify="center" py={8}><LoadingSpinner /></Flex>}

      {query.isError && (
        <Callout tone="danger" compact>
          {t('backtest.strategies.loadFailed')}
        </Callout>
      )}

      {query.data && (
        <VStack align="stretch" gap={1} maxH="380px" overflowY="auto" pr={2}>
          {allStrategies.length === 0 && (
            <Text color="fg.muted" fontSize="sm">{t('backtest.strategies.empty')}</Text>
          )}
          {allStrategies.map((s) => (
            <StrategyCard
              key={s.id}
              strategy={s}
              isSelected={selected.has(s.id)}
              params={state.strategyParams}
              onToggle={() => toggleStrategy(s.id)}
              onParamChange={setStrategyParam}
            />
          ))}
        </VStack>
      )}
    </VStack>
  );
};
