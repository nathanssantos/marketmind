import { Badge, Button } from '@renderer/components/ui';
import { Box, Flex, Spinner, Text, VStack } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSettings } from 'react-icons/lu';
import type { SymbolInfo } from './popularSymbols';
import { SelectableRow, SymbolRow } from './SymbolRow';
import type { SymbolSections } from './useSymbolSections';

interface SectionHeaderProps {
  label: string;
  action?: ReactNode;
}

const SectionHeader = ({ label, action }: SectionHeaderProps): ReactElement => {
  const title = (
    <Text fontSize="2xs" fontWeight="semibold" color="fg.muted" letterSpacing="wide">
      {label}
    </Text>
  );

  return (
    <Box px={3} py={1.5} bg="bg.subtle">
      {action ? <Flex align="center" justify="space-between">{title}{action}</Flex> : title}
    </Box>
  );
};

interface SymbolListProps {
  sections: SymbolSections;
  selectedSymbol: string;
  marketType: MarketType;
  onSelect: (symbol: string, marketType: MarketType) => void;
  onManageCustomSymbols: () => void;
}

export const SymbolList = ({ sections, selectedSymbol, marketType, onSelect, onManageCustomSymbols }: SymbolListProps): ReactElement => {
  const { t } = useTranslation();

  const renderSymbolRow = (info: SymbolInfo): ReactElement => (
    <SymbolRow
      key={info.symbol}
      info={info}
      isFutures={marketType === 'FUTURES'}
      hasOpenPositionDot={sections.isSearching && sections.openPositionSymbols.has(info.symbol)}
      isSelected={selectedSymbol === info.symbol}
      onSelect={() => onSelect(info.symbol, info.isCustom ? 'SPOT' : marketType)}
    />
  );

  const renderSection = (label: string, symbols: SymbolInfo[]): ReactElement | null => {
    if (symbols.length === 0) return null;
    return (
      <>
        <SectionHeader label={label} />
        {symbols.map(renderSymbolRow)}
      </>
    );
  };

  if (sections.isLoading) {
    return (
      <Flex align="center" justify="center" py={4}>
        <Spinner size="sm" />
      </Flex>
    );
  }

  if (sections.isEmpty) {
    return (
      <Box p={4} textAlign="center">
        <Text color="fg.muted" fontSize="xs">
          {sections.isSearching ? t('symbolSelector.noSymbolsFound') : t('common.typeToSearch')}
        </Text>
      </Box>
    );
  }

  if (sections.isSearching) {
    return (
      <VStack gap={0} align="stretch">
        {sections.found.map(renderSymbolRow)}
      </VStack>
    );
  }

  return (
    <VStack gap={0} align="stretch">
      {renderSection(t('symbolSelector.openPositions'), sections.openPositions)}
      {renderSection(t('symbolSelector.activeCharts'), sections.activeCharts)}
      <SectionHeader label={t('symbolSelector.popularSymbols')} />
      {sections.popular.map(renderSymbolRow)}
      <SectionHeader
        label={t('symbolSelector.customSymbols')}
        action={
          <Button size="2xs" variant="ghost" onClick={onManageCustomSymbols} data-testid="symbol-selector-manage-custom">
            <LuSettings size={11} />
            {t('customSymbols.manage')}
          </Button>
        }
      />
      {sections.custom.map(({ symbol, name }) => (
        <SelectableRow
          key={symbol}
          title={symbol}
          subtitle={name}
          badges={
            <Badge size="xs" colorPalette="purple" variant="subtle" px={2}>
              {t('customSymbols.index')}
            </Badge>
          }
          isSelected={selectedSymbol === symbol}
          onSelect={() => onSelect(symbol, 'SPOT')}
        />
      ))}
    </VStack>
  );
};
