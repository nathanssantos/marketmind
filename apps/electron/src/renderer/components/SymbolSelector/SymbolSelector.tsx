import { Badge, Button, CryptoIcon, Input, Popover } from '@renderer/components/ui';
import { Box, Flex, Spinner, Text, VStack } from '@chakra-ui/react';
import type { AssetClass, MarketType } from '@marketmind/types';
import { useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuBuilding2, LuCoins, LuSettings } from 'react-icons/lu';
import { useBackendCustomSymbols } from '../../hooks/useBackendCustomSymbols';
import { useDisclosure } from '../../hooks/useDisclosure';
import { CustomSymbolsDialog } from '../CustomSymbols/CustomSymbolsDialog';
import { SelectableRow, SymbolRow } from './SymbolRow';
import type { SymbolInfo } from './popularSymbols';
import { baseAssetOf } from './symbolSections';
import { useSymbolSections } from './useSymbolSections';

const ToggleRow = ({ children }: { children: ReactNode }): ReactElement => (
  <Flex p={2} gap={1} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
    {children}
  </Flex>
);

interface ToggleChoiceProps {
  isActive: boolean;
  activeColor: string;
  onClick: () => void;
  children: ReactNode;
}

const ToggleChoice = ({ isActive, activeColor, onClick, children }: ToggleChoiceProps): ReactElement => (
  <Button size="2xs" variant="outline" color={isActive ? activeColor : 'fg.muted'} onClick={onClick} flex={1}>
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
  onChange: (symbol: string, marketType?: MarketType, assetClass?: AssetClass) => void;
  marketType?: MarketType;
  onMarketTypeChange?: (marketType: MarketType) => void;
  assetClass?: AssetClass;
  onAssetClassChange?: (assetClass: AssetClass) => void;
  showMarketTypeToggle?: boolean;
  showAssetClassToggle?: boolean;
}

export const SymbolSelector = ({
  value,
  onChange,
  marketType: externalMarketType,
  onMarketTypeChange,
  assetClass: externalAssetClass,
  onAssetClassChange,
  showMarketTypeToggle = false,
  showAssetClassToggle = false,
}: SymbolSelectorProps): ReactElement => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const customSymbolsManage = useDisclosure();
  const [searchQuery, setSearchQuery] = useState('');
  const [internalMarketType, setInternalMarketType] = useState<MarketType>('FUTURES');
  const [internalAssetClass, setInternalAssetClass] = useState<AssetClass>('CRYPTO');
  const { customSymbols: customSymbolsQuery } = useBackendCustomSymbols();

  const marketType = externalMarketType ?? internalMarketType;
  const assetClass = externalAssetClass ?? internalAssetClass;
  const isFutures = marketType === 'FUTURES';
  const isStocks = assetClass === 'STOCKS';
  const sections = useSymbolSections({ value, searchQuery, marketType, assetClass });

  const changeMarketType = (newType: MarketType): void => {
    (onMarketTypeChange ?? setInternalMarketType)(newType);
    setSearchQuery('');
  };

  const changeAssetClass = (newClass: AssetClass): void => {
    (onAssetClassChange ?? setInternalAssetClass)(newClass);
    setSearchQuery('');
  };

  const selectSymbol = (symbol: string, market: { marketType?: MarketType; assetClass?: AssetClass } = {}): void => {
    onChange(symbol, market.marketType ?? marketType, market.assetClass ?? assetClass);
    setIsOpen(false);
    setSearchQuery('');
  };

  const renderSymbolRow = (info: SymbolInfo): ReactElement => (
    <SymbolRow
      key={info.symbol}
      info={info}
      market={{ isFutures, isStocks }}
      hasOpenPositionDot={sections.isSearching && sections.openPositionSymbols.has(info.symbol)}
      isSelected={value === info.symbol}
      onSelect={() => selectSymbol(info.symbol, info.isCustom ? { marketType: 'SPOT' } : undefined)}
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
          onSelect={() => selectSymbol(symbol, { marketType: 'SPOT', assetClass: 'CRYPTO' })}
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
            {baseAssetOf(value, isStocks)}
          </Button>
        }
      >
        <Flex direction="column" maxH="400px">
          {showAssetClassToggle && (
            <ToggleRow>
              <ToggleChoice isActive={!isStocks} activeColor="trading.info" onClick={() => changeAssetClass('CRYPTO')}>
                <LuCoins />
                {t('symbolSelector.crypto')}
              </ToggleChoice>
              <ToggleChoice isActive={isStocks} activeColor="trading.profit" onClick={() => changeAssetClass('STOCKS')}>
                <LuBuilding2 />
                {t('symbolSelector.stocks')}
              </ToggleChoice>
            </ToggleRow>
          )}
          {showMarketTypeToggle && !isStocks && (
            <ToggleRow>
              <ToggleChoice isActive={!isFutures} activeColor="accent.solid" onClick={() => changeMarketType('SPOT')}>
                Spot
              </ToggleChoice>
              <ToggleChoice isActive={isFutures} activeColor="accent.solid" onClick={() => changeMarketType('FUTURES')}>
                Futures
              </ToggleChoice>
            </ToggleRow>
          )}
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
