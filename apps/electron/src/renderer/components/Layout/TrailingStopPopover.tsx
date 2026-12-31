import { Box, HStack, Text, VStack } from '@chakra-ui/react';
import { Button, Popover, Switch, TooltipWrapper } from '@renderer/components/ui';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useTrailingStopPlacementStore } from '@renderer/store/trailingStopPlacementStore';
import { memo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCrosshair } from 'react-icons/lu';
import { TrailingStopSection } from '../Trading/WatcherManager/TrailingStopSection';
import { useSymbolTrailing } from './useSymbolTrailing';

const SIDES = [
  { side: 'Long', color: 'trading.long' },
  { side: 'Short', color: 'trading.short' },
] as const;

interface ManualActivationRowProps {
  label: string;
  color: string;
  isActivated: boolean;
  onChange: (isActivated: boolean) => void;
}

const ManualActivationRow = ({ label, color, isActivated, onChange }: ManualActivationRowProps): ReactElement => (
  <HStack justify="space-between" px={2} py={1.5} borderRadius="md" borderWidth="1px" borderColor="border">
    <Text fontSize="xs" fontWeight="medium" color={color}>
      {label}
    </Text>
    <Switch checked={isActivated} onCheckedChange={onChange} size="sm" />
  </HStack>
);

interface TrailingStopPopoverProps {
  symbol: string;
  triggerElement: ReactNode;
}

export const TrailingStopPopover = memo(({ symbol, triggerElement }: TrailingStopPopoverProps) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id ?? '';
  const { settings, changeSetting, ownConfig, updateSoon, isPending } = useSymbolTrailing(walletId, symbol);
  const activatePlacement = useTrailingStopPlacementStore((s) => s.activate);

  const placeOnChart = (): void => {
    setIsOpen(false);
    activatePlacement();
  };

  if (!walletId) return null;

  return (
    <Box position="relative" lineHeight={0}>
      <Popover
        open={isOpen}
        onOpenChange={(details) => setIsOpen(details.open)}
        width="280px"
        positioning={{ placement: 'bottom-start', offset: { mainAxis: 8 } }}
        trigger={<Box>{triggerElement}</Box>}
      >
        <VStack gap={2} p={3} align="stretch" maxH="min(80vh, var(--available-height, 80vh))" overflowY="auto">
          <HStack justify="space-between">
            <Text fontSize="xs" fontWeight="semibold" color="fg">
              {t('positionTrailingStop.title')} - {symbol}
            </Text>
            <TooltipWrapper label={t('positionTrailingStop.placeOnChart')}>
              <Button
                size="2xs"
                variant="outline"
                colorPalette="orange"
                onClick={placeOnChart}
                h="20px"
                px={2}
                fontSize="xs"
              >
                <LuCrosshair size={12} />
                {t('positionTrailingStop.placeOnChart')}
              </Button>
            </TooltipWrapper>
          </HStack>

          {ownConfig && (
            <HStack justify="space-between" p={1.5} bg="bg.subtle" borderRadius="md">
              <Text fontSize="xs" fontWeight="medium">
                {t('positionTrailingStop.useIndividualConfig')}
              </Text>
              <Switch checked onCheckedChange={(checked) => updateSoon({ useIndividualConfig: checked })} size="sm" />
            </HStack>
          )}

          <TrailingStopSection compact settings={settings} onChange={changeSetting} isPending={isPending} />

          {ownConfig && SIDES.filter(({ side }) => settings[`trailingActivationMode${side}`] === 'manual').map(({ side, color }) => (
            <ManualActivationRow
              key={side}
              label={t(`positionTrailingStop.activateTrailing${side}`)}
              color={color}
              isActivated={ownConfig[`manualTrailingActivated${side}`] ?? false}
              onChange={(checked) => updateSoon({ [`manualTrailingActivated${side}`]: checked })}
            />
          ))}
        </VStack>
      </Popover>
    </Box>
  );
});

TrailingStopPopover.displayName = 'TrailingStopPopover';
