import { Badge, Button, CryptoIcon, Input, Popover } from '@renderer/components/ui';
import { Box, Flex, Spinner, Text, VStack } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSettings } from 'react-icons/lu';
import { useBackendCustomSymbols } from '../../hooks/useBackendCustomSymbols';
import { useDisclosure } from '../../hooks/useDisclosure';
import { CustomSymbolsDialog } from '../CustomSymbols/CustomSymbolsDialog';
import { SelectableRow, SymbolRow } from './SymbolRow';
import type { SymbolInfo } from './popularSymbols';
import { baseAssetOf } from './symbolSections';
import { useSymbolSections } from './useSymbolSections';

interface ToggleChoiceProps {
  isActive: boolean;
  onClick: () => void;
  children: ReactNode;
}

const ToggleChoice = ({ isActive, onClick, children }: ToggleChoiceProps): ReactElement => (
  <Button size="2xs" variant="outline" color={isActive ? 'accent.solid' : 'fg.muted'} onClick={onClick} flex={1}>
    {children}
  </Button>
);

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

interface SymbolSelectorProps {
  value: string;
  onChange: (symbol: string, marketType: MarketType) => void;
  marketType: MarketType;
  onMarketTypeChange: (marketType: MarketType) => void;
}

export const SymbolSelector = ({
  value,
  onChange,
  marketType,
  onMarketTypeChange,
}: SymbolSelectorProps): ReactElement => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const customSymbolsManage = useDisclosure();
  const [searchQuery, setSearchQuery] = useState('');
  const { customSymbols: customSymbolsQuery } = useBackendCustomSymbols();

  const isFutures = marketType === 'FUTURES';
  const sections = useSymbolSections({ value, searchQuery, marketType });

  const changeMarketType = (newType: MarketType): void => {
    onMarketTypeChange(newType);
    setSearchQuery('');
  };

  const selectSymbol = (symbol: string, listedOn = marketType): void => {
    onChange(symbol, listedOn);
    setIsOpen(false);
    setSearchQuery('');
  };

  const renderSymbolRow = (info: SymbolInfo): ReactElement => (
    <SymbolRow
      key={info.symbol}
      info={info}
      isFutures={isFutures}
      hasOpenPositionDot={sections.isSearching && sections.openPositionSymbols.has(info.symbol)}
      isSelected={value === info.symbol}
      onSelect={() => selectSymbol(info.symbol, info.isCustom ? 'SPOT' : marketType)}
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

  const manageCustomSymbols = (
    <Button
      size="2xs"
      variant="ghost"
      onClick={() => {
        setIsOpen(false);
        customSymbolsManage.open();
      }}
      data-testid="symbol-selector-manage-custom"
    >
      <LuSettings size={11} />
      {t('customSymbols.manage')}
    </Button>
  );

  const renderBrowseSections = (): ReactElement => (
    <>
      {renderSection(t('symbolSelector.openPositions'), sections.openPositions)}
      {renderSection(t('symbolSelector.activeCharts'), sections.activeCharts)}
      <SectionHeader label={t('symbolSelector.popularSymbols')} />
      {sections.popular.map(renderSymbolRow)}
      <SectionHeader label={t('symbolSelector.customSymbols')} action={manageCustomSymbols} />
      {(customSymbolsQuery.data ?? []).map(({ symbol, name }) => (
        <SelectableRow
          key={symbol}
          title={symbol}
          subtitle={name}
          badges={
            <Badge size="xs" colorPalette="purple" variant="subtle" px={2}>
              {t('customSymbols.index')}
            </Badge>
          }
          isSelected={value === symbol}
          onSelect={() => selectSymbol(symbol, 'SPOT')}
        />
      ))}
    </>
  );

  const renderSymbols = (): ReactElement => {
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

    return (
      <VStack gap={0} align="stretch">
        {sections.isSearching ? sections.found.map(renderSymbolRow) : renderBrowseSections()}
      </VStack>
    );
  };

  return (
    <>
      <Popover
        open={isOpen}
        onOpenChange={(e) => setIsOpen(e.open)}
        showArrow={false}
        width="320px"
        positioning={{ placement: 'bottom-start', offset: { mainAxis: 8 } }}
        trigger={
          <Button
            aria-label={t('symbolSelector.label')}
            size="2xs"
            variant="outline"
            color="fg.muted"
            fontWeight="medium"
            gap={1.5}
          >
            <CryptoIcon symbol={value} size={14} />
            {baseAssetOf(value)}
          </Button>
        }
      >
        <Flex direction="column" maxH="400px">
          <Flex p={2} gap={1} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
            <ToggleChoice isActive={!isFutures} onClick={() => changeMarketType('SPOT')}>
              Spot
            </ToggleChoice>
            <ToggleChoice isActive={isFutures} onClick={() => changeMarketType('FUTURES')}>
              Futures
            </ToggleChoice>
          </Flex>
          <Box p={2} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
            <Input
              placeholder={t('symbolSelector.searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              size="xs"
              bg="bg.muted"
              borderColor="border"
              _focus={{ borderColor: 'accent.solid' }}
              autoFocus
              data-autofocus
              px={3}
            />
          </Box>

          <Box overflowY="auto" flex={1}>
            {renderSymbols()}
          </Box>
        </Flex>
      </Popover>
      <CustomSymbolsDialog isOpen={customSymbolsManage.isOpen} onClose={customSymbolsManage.close} />
    </>
  );
};
