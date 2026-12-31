import { Badge, CryptoIcon } from '@renderer/components/ui';
import { Box, Flex, Text } from '@chakra-ui/react';
import type { ReactElement, ReactNode } from 'react';
import { LuBuilding2 } from 'react-icons/lu';
import type { SymbolInfo } from './popularSymbols';
import type { SymbolMarket } from './symbolSections';

interface SelectableRowProps {
  title: string;
  subtitle: string;
  icon?: ReactNode;
  badges: ReactNode;
  isSelected: boolean;
  onSelect: () => void;
}

export const SelectableRow = ({ title, subtitle, icon, badges, isSelected, onSelect }: SelectableRowProps): ReactElement => (
  <Box
    px={3}
    py={2}
    cursor="pointer"
    bg={isSelected ? 'bg.muted' : 'transparent'}
    _hover={{ bg: 'bg.muted' }}
    onClick={onSelect}
    borderBottomWidth="1px"
    borderColor="border"
  >
    <Flex align="center" justify="space-between">
      <Flex align="center" gap={2}>
        {icon}
        <Flex direction="column">
          <Text fontWeight={isSelected ? 'semibold' : 'medium'} fontSize="xs" color="fg">
            {title}
          </Text>
          <Text fontSize="2xs" color="fg.muted">
            {subtitle}
          </Text>
        </Flex>
      </Flex>
      {badges}
    </Flex>
  </Box>
);

const StockIcon = (): ReactElement => (
  <Flex align="center" justify="center" w="20px" h="20px" borderRadius="md" bg="green.subtle" color="green.fg">
    <LuBuilding2 size={12} />
  </Flex>
);

const marketBadge = ({ isFutures, isStocks }: SymbolMarket): { palette: string; label: string } => {
  if (isStocks) return { palette: 'green', label: 'STK' };
  return isFutures ? { palette: 'orange', label: 'FUT' } : { palette: 'blue', label: 'SPOT' };
};

interface SymbolRowProps {
  info: SymbolInfo;
  market: SymbolMarket;
  hasOpenPositionDot?: boolean;
  isSelected: boolean;
  onSelect: () => void;
}

export const SymbolRow = ({ info, market, hasOpenPositionDot = false, isSelected, onSelect }: SymbolRowProps): ReactElement => {
  const { palette, label } = marketBadge(market);

  return (
    <SelectableRow
      title={market.isStocks ? info.symbol : `${info.baseAsset}/${info.quoteAsset}`}
      subtitle={info.displayName}
      icon={market.isStocks ? <StockIcon /> : <CryptoIcon symbol={info.symbol} size={20} />}
      badges={
        <Flex align="center" gap={1}>
          {hasOpenPositionDot && <Box w="6px" h="6px" borderRadius="full" bg="green.fg" />}
          <Badge size="xs" colorPalette={palette} variant="subtle" px={2}>
            {label}
          </Badge>
        </Flex>
      }
      isSelected={isSelected}
      onSelect={onSelect}
    />
  );
};
