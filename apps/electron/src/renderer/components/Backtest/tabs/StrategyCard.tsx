import { Box, Grid, HStack, Text, VStack } from '@chakra-ui/react';
import { Badge, Checkbox, Field, NumberInput } from '@renderer/components/ui';
import type { RouterOutputs } from '@renderer/services/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { TestedTimeframesBadge } from '../../Trading/TestedTimeframesBadge';

type ListedStrategy = RouterOutputs['setupDetection']['listStrategies'][number];
type OptionalStrategyField = 'tags' | 'requiresTimeframes' | 'testedTimeframes' | 'parameters';

export type Strategy = Omit<ListedStrategy, OptionalStrategyField> & Partial<Pick<ListedStrategy, OptionalStrategyField>>;

type ParamChange = (key: string, value: number | undefined) => void;

const TAGS_SHOWN = 5;

const STATUS_PALETTE: Record<string, string> = {
  active: 'green',
  experimental: 'yellow',
  deprecated: 'gray',
  unprofitable: 'red',
};

interface StrategyParamsProps {
  strategyId: string;
  parameters: ListedStrategy['parameters'];
  params: Record<string, number> | undefined;
  onParamChange: ParamChange;
}

const StrategyParams = ({ strategyId, parameters, params, onParamChange }: StrategyParamsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box
      mt={1}
      pt={2}
      borderTopWidth="1px"
      borderColor="border"
      onClick={(e) => e.stopPropagation()}
    >
      <Text fontSize="2xs" color="fg.muted" textTransform="uppercase" mb={1.5}>
        {t('backtest.strategies.paramsTitle')}
      </Text>
      <Grid templateColumns="repeat(2, 1fr)" gap={2}>
        {parameters.map((parameter) => (
          <Field key={parameter.key} label={parameter.key} helperText={parameter.description}>
            <NumberInput
              value={params?.[parameter.key] ?? parameter.default}
              onChange={({ target }) => onParamChange(parameter.key, target.value === '' ? undefined : Number(target.value))}
              min={parameter.min}
              max={parameter.max}
              step={parameter.step ?? 1}
              size="xs"
              data-testid={`param-${strategyId}-${parameter.key}`}
            />
          </Field>
        ))}
      </Grid>
    </Box>
  );
};

interface StrategyCardProps extends Pick<StrategyParamsProps, 'params' | 'onParamChange'> {
  strategy: Strategy;
  isSelected: boolean;
  onToggle: () => void;
}

export const StrategyCard = ({ strategy, isSelected, params, onToggle, onParamChange }: StrategyCardProps): ReactElement => {
  const { t } = useTranslation();
  const { id, name, description, status, tags = [], requiresTimeframes = [], testedTimeframes, parameters = [] } = strategy;

  return (
    <Box
      p={2}
      borderWidth="1px"
      borderColor={isSelected ? 'blue.muted' : 'border'}
      borderRadius="md"
      cursor="pointer"
      onClick={onToggle}
      _hover={{ bg: 'bg.subtle' }}
    >
      <HStack align="start" gap={3}>
        <Checkbox checked={isSelected} onCheckedChange={onToggle} />
        <VStack align="stretch" flex={1} gap={1}>
          <HStack justify="space-between">
            <HStack gap={2} flex={1} minW={0}>
              <Text fontSize="sm" fontWeight="medium">{name}</Text>
              <TestedTimeframesBadge timeframes={testedTimeframes} />
              {requiresTimeframes.length > 0 && (
                <Badge colorPalette="purple" size="xs" data-testid={`htf-badge-${id}`}>
                  {t('backtest.strategies.htfBadge', { tfs: requiresTimeframes.join(', ') })}
                </Badge>
              )}
            </HStack>
            <Badge colorPalette={STATUS_PALETTE[status] ?? 'gray'} size="xs">{status}</Badge>
          </HStack>
          {description && (
            <Text fontSize="xs" color="fg.muted">{description}</Text>
          )}
          {tags.length > 0 && (
            <HStack gap={1} flexWrap="wrap">
              {tags.slice(0, TAGS_SHOWN).map((tag) => (
                <Badge key={tag} size="xs" variant="subtle">{tag}</Badge>
              ))}
            </HStack>
          )}
          {isSelected && parameters.length > 0 && (
            <StrategyParams strategyId={id} parameters={parameters} params={params} onParamChange={onParamChange} />
          )}
        </VStack>
      </HStack>
    </Box>
  );
};
