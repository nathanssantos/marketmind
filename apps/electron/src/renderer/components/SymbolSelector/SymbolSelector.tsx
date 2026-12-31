import { Button, CryptoIcon, Input, Popover } from '@renderer/components/ui';
import { Box, Flex } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDisclosure } from '../../hooks/useDisclosure';
import { CustomSymbolsDialog } from '../CustomSymbols/CustomSymbolsDialog';
import { SymbolList } from './SymbolList';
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

  const isFutures = marketType === 'FUTURES';
  const sections = useSymbolSections({ value, searchQuery, marketType });

  const changeMarketType = (newType: MarketType): void => {
    onMarketTypeChange(newType);
    setSearchQuery('');
  };

  const selectSymbol = (symbol: string, listedOn: MarketType): void => {
    onChange(symbol, listedOn);
    setIsOpen(false);
    setSearchQuery('');
  };

  const manageCustomSymbols = (): void => {
    setIsOpen(false);
    customSymbolsManage.open();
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
              {t('trading.wallets.marketSpot')}
            </ToggleChoice>
            <ToggleChoice isActive={isFutures} onClick={() => changeMarketType('FUTURES')}>
              {t('trading.wallets.marketFutures')}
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
            <SymbolList
              sections={sections}
              selectedSymbol={value}
              marketType={marketType}
              onSelect={selectSymbol}
              onManageCustomSymbols={manageCustomSymbols}
            />
          </Box>
        </Flex>
      </Popover>
      <CustomSymbolsDialog isOpen={customSymbolsManage.isOpen} onClose={customSymbolsManage.close} />
    </>
  );
};
