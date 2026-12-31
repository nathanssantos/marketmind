import { Badge, Button, EmptyState, FormSection, Input } from '@renderer/components/ui';
import { trpc } from '@renderer/utils/trpc';
import { Box, Flex, HStack } from '@chakra-ui/react';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus, LuX } from 'react-icons/lu';

export const HeatmapAlwaysCollectSection = (): ReactElement => {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const { data } = trpc.heatmap.getAlwaysCollectSymbols.useQuery();
  const symbols = data ?? [];
  const [newSymbol, setNewSymbol] = useState('');

  const addMutation = trpc.heatmap.addAlwaysCollectSymbol.useMutation({
    onSuccess: () => { setNewSymbol(''); void utils.heatmap.getAlwaysCollectSymbols.invalidate(); },
  });

  const removeMutation = trpc.heatmap.removeAlwaysCollectSymbol.useMutation({
    onSuccess: () => void utils.heatmap.getAlwaysCollectSymbols.invalidate(),
  });

  const handleAdd = (): void => {
    const symbol = newSymbol.trim().toUpperCase();
    if (symbol && !symbols.includes(symbol)) addMutation.mutate({ symbol });
  };

  return (
    <FormSection
      title={t('settings.data.heatmap.title')}
      description={t('settings.data.heatmap.description')}
    >
      <HStack gap={2}>
        <Input
          size="sm"
          placeholder={t('settings.data.heatmap.placeholder')}
          value={newSymbol}
          onChange={(e) => setNewSymbol(e.target.value.toUpperCase())}
          onKeyDown={(e) => { if (e.key === 'Enter') handleAdd(); }}
          maxW="200px"
        />
        <Button size="sm" variant="outline" onClick={handleAdd} loading={addMutation.isPending}>
          <LuPlus />
          {t('settings.data.heatmap.add')}
        </Button>
      </HStack>

      {symbols.length > 0 ? (
        <Flex gap={2} flexWrap="wrap">
          {symbols.map((symbol) => (
            <Badge key={symbol} size="md" px={2} py={0.5} colorPalette="blue">
              {symbol}
              <Box as="button" ml={1} cursor="pointer" opacity={0.7} _hover={{ opacity: 1 }} onClick={() => removeMutation.mutate({ symbol })}>
                <LuX size={12} />
              </Box>
            </Badge>
          ))}
        </Flex>
      ) : (
        <EmptyState title={t('settings.data.heatmap.empty')} />
      )}
    </FormSection>
  );
};
