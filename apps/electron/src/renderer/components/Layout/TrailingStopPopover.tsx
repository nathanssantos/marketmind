import { Box, HStack, Text, VStack } from '@chakra-ui/react';
import { Button, Popover, Switch, ToggleIconButton, TooltipWrapper } from '@renderer/components/ui';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { usePollingInterval } from '@renderer/hooks/usePollingInterval';
import { useTrailingStopPlacementStore } from '@renderer/store/trailingStopPlacementStore';
import { trpc } from '@renderer/utils/trpc';
import { executionTrails } from '@marketmind/utils';
import { memo, useCallback, useMemo, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCrosshair, LuShield } from 'react-icons/lu';
import { TrailingStopSection } from '../Trading/WatcherManager/TrailingStopSection';
import { resolveTrailingStopValues } from './trailingStopValues';
import { useSymbolTrailingUpdate } from './useSymbolTrailingUpdate';

const POSITION_OPENED_FROM_TICKET = { setupType: null };
const POLLING_MS = 10_000;
const STALE_MS = 5000;

const describeActivation = (mode: 'auto' | 'manual', ratio: number): string =>
  (mode === 'auto' ? `Auto ${(ratio * 100).toFixed(0)}%` : 'Manual');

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
  triggerElement?: ReactNode;
}

export const TrailingStopPopover = memo(({ symbol, triggerElement }: TrailingStopPopoverProps) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);

  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id ?? '';
  const pollingInterval = usePollingInterval(POLLING_MS, { wsBacked: true });

  const { data: symbolConfig } = trpc.trading.getSymbolTrailingConfig.useQuery(
    { walletId, symbol },
    { enabled: !!walletId && !!symbol, refetchInterval: pollingInterval, staleTime: STALE_MS }
  );

  const { data: walletConfig } = trpc.autoTrading.getConfig.useQuery(
    { walletId },
    { enabled: !!walletId, refetchInterval: pollingInterval, staleTime: STALE_MS }
  );

  const { updateSoon, isPending } = useSymbolTrailingUpdate(walletId, symbol);

  const useIndividualConfig = symbolConfig?.useIndividualConfig ?? false;
  const isTrailingActive = executionTrails({ execution: POSITION_OPENED_FROM_TICKET, symbolConfig, walletConfig });
  const values = useMemo(() => resolveTrailingStopValues(symbolConfig, walletConfig), [symbolConfig, walletConfig]);

  const title = t('positionTrailingStop.title');
  const longActivation = describeActivation(values.activationModeLong, values.trailingActivationPercentLong);
  const shortActivation = describeActivation(values.activationModeShort, values.trailingActivationPercentShort);
  const tooltipLabel = isTrailingActive
    ? `${title}\nLONG: ${longActivation}\nSHORT: ${shortActivation}`
    : `${title} - ${t('common.disabled')}`;

  const setSymbolTrailing = useCallback((enabled: boolean) => {
    updateSoon({ trailingStopEnabled: enabled, useIndividualConfig: true });
  }, [updateSoon]);

  const handleContextMenu = useCallback((e: MouseEvent) => {
    e.preventDefault();
    setIsOpen((prev) => !prev);
  }, []);

  const activatePlacement = useTrailingStopPlacementStore((s) => s.activate);

  const handlePlaceOnChart = useCallback(() => {
    setIsOpen(false);
    activatePlacement();
  }, [activatePlacement]);

  if (!walletId) return null;

  return (
    <Box position="relative" lineHeight={0}>
      <Popover
        open={isOpen}
        onOpenChange={(details) => setIsOpen(details.open)}
        width="280px"
        positioning={{ placement: 'bottom-start', offset: { mainAxis: 8 } }}
        trigger={
          <Box>
            {triggerElement ?? (
              <TooltipWrapper label={tooltipLabel} showArrow placement="bottom" isDisabled={isOpen}>
                <ToggleIconButton
                  active={isTrailingActive}
                  aria-label={title}
                  size="2xs"
                  h="22px"
                  w="22px"
                  onClick={() => setSymbolTrailing(!isTrailingActive)}
                  onContextMenu={handleContextMenu}
                >
                  <LuShield />
                </ToggleIconButton>
              </TooltipWrapper>
            )}
          </Box>
        }
      >
        <VStack gap={2} p={3} align="stretch" maxH="min(80vh, var(--available-height, 80vh))" overflowY="auto">
          <HStack justify="space-between">
            <Text fontSize="xs" fontWeight="semibold" color="fg">
              {title} - {symbol}
            </Text>
            <TooltipWrapper label={t('positionTrailingStop.placeOnChart')}>
              <Button
                size="2xs"
                variant="outline"
                colorPalette="orange"
                onClick={handlePlaceOnChart}
                h="20px"
                px={2}
                fontSize="xs"
              >
                <LuCrosshair size={12} />
                {t('positionTrailingStop.placeOnChart')}
              </Button>
            </TooltipWrapper>
          </HStack>

          {useIndividualConfig && (
            <HStack justify="space-between" p={1.5} bg="bg.subtle" borderRadius="md">
              <Text fontSize="xs" fontWeight="medium">
                {t('positionTrailingStop.useIndividualConfig')}
              </Text>
              <Switch
                checked={useIndividualConfig}
                onCheckedChange={(checked) => updateSoon({ useIndividualConfig: checked })}
                size="sm"
              />
            </HStack>
          )}

          <TrailingStopSection
            compact
            trailingStopEnabled={isTrailingActive}
            onTrailingStopEnabledChange={setSymbolTrailing}
            trailingActivationPercentLong={values.trailingActivationPercentLong}
            onTrailingActivationPercentLongChange={(value) => updateSoon({ trailingActivationPercentLong: value.toString() })}
            trailingActivationPercentShort={values.trailingActivationPercentShort}
            onTrailingActivationPercentShortChange={(value) => updateSoon({ trailingActivationPercentShort: value.toString() })}
            trailingDistancePercentLong={values.trailingDistancePercentLong}
            onTrailingDistancePercentLongChange={(value) => updateSoon({ trailingDistancePercentLong: value.toString() })}
            trailingDistancePercentShort={values.trailingDistancePercentShort}
            onTrailingDistancePercentShortChange={(value) => updateSoon({ trailingDistancePercentShort: value.toString() })}
            indicatorInterval={values.indicatorInterval}
            onIndicatorIntervalChange={(interval) => updateSoon({ indicatorInterval: interval })}
            useAdaptiveTrailing={values.useAdaptiveTrailing}
            onUseAdaptiveTrailingChange={(enabled) => updateSoon({ useAdaptiveTrailing: enabled })}
            trailingDistanceMode={values.trailingDistanceMode}
            onTrailingDistanceModeChange={(mode) => updateSoon({ trailingDistanceMode: mode })}
            trailingStopOffsetPercent={values.trailingStopOffsetPercent}
            onTrailingStopOffsetPercentChange={(value) => updateSoon({ trailingStopOffsetPercent: value.toString() })}
            isPending={isPending}
            activationModeLong={values.activationModeLong}
            onActivationModeLongChange={(mode) => updateSoon({ trailingActivationModeLong: mode })}
            activationModeShort={values.activationModeShort}
            onActivationModeShortChange={(mode) => updateSoon({ trailingActivationModeShort: mode })}
          />

          {useIndividualConfig && values.activationModeLong === 'manual' && (
            <ManualActivationRow
              label={t('positionTrailingStop.activateTrailingLong')}
              color="trading.long"
              isActivated={values.manualTrailingActivatedLong}
              onChange={(checked) => updateSoon({ manualTrailingActivatedLong: checked })}
            />
          )}

          {useIndividualConfig && values.activationModeShort === 'manual' && (
            <ManualActivationRow
              label={t('positionTrailingStop.activateTrailingShort')}
              color="trading.short"
              isActivated={values.manualTrailingActivatedShort}
              onChange={(checked) => updateSoon({ manualTrailingActivatedShort: checked })}
            />
          )}
        </VStack>
      </Popover>
    </Box>
  );
});

TrailingStopPopover.displayName = 'TrailingStopPopover';
