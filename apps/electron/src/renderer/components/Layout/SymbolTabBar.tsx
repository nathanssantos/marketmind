import { Flex, HStack, Text } from '@chakra-ui/react';
import { CryptoIcon, IconButton, ToggleIconButton, TooltipWrapper } from '@renderer/components/ui';
import { useTabTickers, type TabTickerTarget } from '@renderer/hooks/useTabTickers';
import { useDailyChangePct } from '@renderer/store/priceStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import type { MarketType } from '@marketmind/types';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPencil, LuPlus, LuX } from 'react-icons/lu';

const DailyChangeBadge = memo(({
  symbol,
  marketType,
}: {
  symbol: string;
  marketType: MarketType;
}) => {
  const pct = useDailyChangePct(symbol, marketType);
  if (pct === null) return null;
  const isPositive = pct >= 0;
  return (
    <Text
      data-testid={`tab-pct-${symbol}`}
      fontSize="2xs"
      fontWeight="semibold"
      color={isPositive ? 'trading.profit' : 'trading.loss'}
      fontVariantNumeric="tabular-nums"
    >
      {isPositive ? '+' : ''}
      {pct.toFixed(2)}%
    </Text>
  );
});

const SymbolTab = memo(({
  id,
  symbol,
  marketType,
  isActive,
  canClose,
  onActivate,
  onClose,
}: {
  id: string;
  symbol: string;
  marketType: MarketType;
  isActive: boolean;
  canClose: boolean;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
}) => {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);

  return (
    <HStack
      gap={1}
      px={2}
      h="30px"
      cursor="pointer"
      borderBottom="2px solid"
      borderColor={isActive ? 'colorPalette.solid' : 'transparent'}
      _hover={{ bg: 'bg.muted' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => onActivate(id)}
      flexShrink={0}
    >
      <CryptoIcon symbol={symbol} size={14} />
      <Text fontSize="xs" fontWeight={isActive ? 'semibold' : 'normal'} color={isActive ? 'fg' : 'fg.muted'}>
        {symbol}
      </Text>
      <DailyChangeBadge symbol={symbol} marketType={marketType} />
      {canClose && hovered && (
        <TooltipWrapper label={t('panels.tabs.close')} showArrow>
          <IconButton
            aria-label={t('panels.tabs.close')}
            size="2xs"
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation();
              onClose(id);
            }}
          >
            <LuX />
          </IconButton>
        </TooltipWrapper>
      )}
    </HStack>
  );
});

export const SymbolTabBar = memo(() => {
  const { t } = useTranslation();
  const symbolTabs = useLayoutStore((s) => s.symbolTabs);
  const activeSymbolTabId = useLayoutStore((s) => s.activeSymbolTabId);
  const setActiveSymbolTab = useLayoutStore((s) => s.setActiveSymbolTab);
  const addSymbolTab = useLayoutStore((s) => s.addSymbolTab);
  const removeSymbolTab = useLayoutStore((s) => s.removeSymbolTab);
  const gridEditMode = useLayoutStore((s) => s.gridEditMode);
  const toggleGridEditMode = useLayoutStore((s) => s.toggleGridEditMode);

  const tickerTargets = useMemo<TabTickerTarget[]>(() => {
    const uniq = new Map<string, TabTickerTarget>();
    for (const { symbol, marketType } of symbolTabs) {
      if (!symbol) continue;
      const key = `${symbol}:${marketType}`;
      if (!uniq.has(key)) uniq.set(key, { symbol, marketType });
    }
    return Array.from(uniq.values());
  }, [symbolTabs]);

  useTabTickers(tickerTargets);

  const handleActivate = useCallback(
    (id: string) => setActiveSymbolTab(id),
    [setActiveSymbolTab],
  );

  const handleClose = useCallback(
    (id: string) => removeSymbolTab(id),
    [removeSymbolTab],
  );

  const handleAdd = useCallback(
    () => addSymbolTab('BTCUSDT', 'FUTURES'),
    [addSymbolTab],
  );

  const canClose = symbolTabs.length > 1;

  return (
    <Flex align="center" h="32px" bg="bg.panel" borderBottom="1px solid" borderColor="border" overflow="hidden">
      <Flex align="center" overflow="auto" flex={1} css={{ '&::-webkit-scrollbar': { display: 'none' } }}>
        {symbolTabs.map((tab) => (
          <SymbolTab
            key={tab.id}
            id={tab.id}
            symbol={tab.symbol}
            marketType={tab.marketType}
            isActive={tab.id === activeSymbolTabId}
            canClose={canClose}
            onActivate={handleActivate}
            onClose={handleClose}
          />
        ))}
      </Flex>
      <TooltipWrapper label={t('panels.tabs.new')} showArrow>
        <IconButton aria-label={t('panels.tabs.new')} size="2xs" variant="outline" color="fg.muted" mx={1} onClick={handleAdd}>
          <LuPlus />
        </IconButton>
      </TooltipWrapper>
      <TooltipWrapper label={t('panels.editLayout')} showArrow>
        <ToggleIconButton
          active={gridEditMode}
          size="2xs"
          aria-label={t('panels.editLayout')}
          aria-pressed={gridEditMode}
          onClick={toggleGridEditMode}
          mr={2}
          data-testid="toolbar-edit-layout-button"
        >
          <LuPencil />
        </ToggleIconButton>
      </TooltipWrapper>
    </Flex>
  );
});
