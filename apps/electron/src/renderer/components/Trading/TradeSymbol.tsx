import { Flex, Text, type FlexProps } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { CryptoIcon } from '@renderer/components/ui';
import type { ReactElement } from 'react';

export type NavigateToSymbol = (symbol: string, marketType?: MarketType) => void;

interface TradeSymbolProps {
  symbol: string;
  marketType?: MarketType;
  onNavigateToSymbol?: NavigateToSymbol;
}

interface SymbolLinkProps extends TradeSymbolProps {
  iconSize: number;
  text: { fontWeight: string; fontSize?: string };
}

const CARD_ICON_PX = 16;
const ROW_ICON_PX = 14;

const SymbolLink = ({ symbol, marketType, onNavigateToSymbol, iconSize, text }: SymbolLinkProps): ReactElement => {
  const navigate = (): void => onNavigateToSymbol?.(symbol, marketType);
  const cursor = onNavigateToSymbol ? 'pointer' : 'default';

  return (
    <>
      <CryptoIcon symbol={symbol} size={iconSize} onClick={navigate} cursor={cursor} />
      <Text
        {...text}
        cursor={cursor}
        _hover={onNavigateToSymbol ? { color: 'accent.solid', textDecoration: 'underline' } : undefined}
        onClick={navigate}
      >
        {symbol}
      </Text>
    </>
  );
};

export const CardSymbol = (props: TradeSymbolProps): ReactElement => (
  <Flex align="center" gap={1.5}>
    <SymbolLink {...props} iconSize={CARD_ICON_PX} text={{ fontWeight: 'bold', fontSize: 'sm' }} />
  </Flex>
);

interface RowSymbolProps extends TradeSymbolProps {
  side?: 'long' | 'short';
}

const sideStripe = (side: 'long' | 'short'): Pick<FlexProps, 'borderLeft' | 'borderColor' | 'pl' | 'ml' | 'my'> => ({
  borderLeft: '3px solid',
  borderColor: `trading.${side}`,
  pl: 1.5,
  ml: -1.5,
  my: -1,
});

export const RowSymbol = ({ side, ...props }: RowSymbolProps): ReactElement => (
  <Flex align="center" gap={1} {...(side ? sideStripe(side) : {})}>
    <SymbolLink {...props} iconSize={ROW_ICON_PX} text={{ fontWeight: 'medium' }} />
  </Flex>
);
