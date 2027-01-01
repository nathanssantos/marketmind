import { Badge, CryptoIcon } from '@renderer/components/ui';
import { Box, Flex, Text } from '@chakra-ui/react';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { SymbolInfo } from './popularSymbols';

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

interface SymbolRowProps {
  info: SymbolInfo;
  isFutures: boolean;
  hasOpenPositionDot?: boolean;
  isSelected: boolean;
  onSelect: () => void;
}

export const SymbolRow = ({ info, isFutures, hasOpenPositionDot = false, isSelected, onSelect }: SymbolRowProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <SelectableRow
      title={`${info.baseAsset}/${info.quoteAsset}`}
      subtitle={info.displayName}
      icon={<CryptoIcon symbol={info.symbol} size={20} />}
      badges={
        <Flex align="center" gap={1}>
          {hasOpenPositionDot && <Box w="6px" h="6px" borderRadius="full" bg="green.fg" />}
          <Badge size="xs" colorPalette={isFutures ? 'orange' : 'blue'} variant="subtle" px={2}>
            {t(isFutures ? 'trading.badges.futuresShort' : 'trading.badges.spot')}
          </Badge>
        </Flex>
      }
      isSelected={isSelected}
      onSelect={onSelect}
    />
  );
};
