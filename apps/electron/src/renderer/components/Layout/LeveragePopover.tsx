import { Box, Text } from '@chakra-ui/react';
import { Button, Popover, TooltipWrapper } from '@renderer/components/ui';
import { LeverageSelector } from '@renderer/components/LeverageSelector';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useIsCustomSymbol } from '@renderer/hooks/useIsCustomSymbol';
import { trpc } from '@renderer/utils/trpc';
import { toaster } from '@renderer/utils/toaster';
import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

const DANGEROUS_ABOVE = 50;
const RISKY_ABOVE = 20;
const FAILURE_TOAST_MS = 6000;

const leverageColor = (leverage: number): string => {
  if (leverage <= 1) return 'fg.muted';
  if (leverage > DANGEROUS_ABOVE) return 'trading.loss';
  return leverage > RISKY_ABOVE ? 'trading.warning' : 'trading.profit';
};

interface LeveragePopoverProps {
  symbol: string;
}

export const LeveragePopover = memo(({ symbol }: LeveragePopoverProps) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id;
  const isCustomSymbol = useIsCustomSymbol(symbol);

  const { data: symbolLeverage } = trpc.futuresTrading.getSymbolLeverage.useQuery(
    { walletId: walletId ?? '', symbol },
    { enabled: !!walletId && !!symbol && !isCustomSymbol },
  );

  const { data: tradeExecutions } = trpc.trading.getTradeExecutions.useQuery(
    { walletId: walletId ?? '', limit: 100 },
    { enabled: !!walletId },
  );

  const hasOpenPosition = (tradeExecutions ?? []).some(
    (e) => e.symbol === symbol && e.status === 'open'
  );

  const utils = trpc.useUtils();
  const setLeverageMutation = trpc.futuresTrading.setLeverage.useMutation({
    onSuccess: ({ leverage }, changed) => {
      utils.futuresTrading.getSymbolLeverage.setData(
        { walletId: changed.walletId, symbol: changed.symbol },
        { leverage },
      );
      void utils.futuresTrading.getPositions.invalidate();
    },
    onError: (error) => {
      toaster.create({
        type: 'error',
        title: t('futures.leverageChangeFailed'),
        description: error.message,
        duration: FAILURE_TOAST_MS,
      });
    },
  });

  const leverage = symbolLeverage?.leverage ?? 1;

  const handleLeverageChange = useCallback((newLeverage: number) => {
    if (!walletId || !symbol) return;
    setLeverageMutation.mutate({ walletId, symbol, leverage: newLeverage });
  }, [walletId, symbol, setLeverageMutation]);

  return (
    <Box position="relative" lineHeight={0}>
      <Popover
        open={isOpen}
        onOpenChange={(details) => setIsOpen(details.open)}
        width="240px"
        positioning={{ placement: 'top-start', offset: { mainAxis: 8 } }}
        trigger={
          <Box>
            <TooltipWrapper
              label={t('futures.leverage')}
              showArrow
              placement="bottom"
              isDisabled={isOpen}
            >
              <Button
                size="2xs"
                variant="outline"
                color={leverageColor(leverage)}
                aria-label={t('futures.leverage')}
                onClick={() => setIsOpen((prev) => !prev)}
                h="20px"
                minH="20px"
                px={1.5}
                minW="32px"
                fontSize="xs"
                fontWeight="bold"
              >
                {`${leverage}x`}
              </Button>
            </TooltipWrapper>
          </Box>
        }
      >
        <Box p={2}>
          <LeverageSelector
            value={leverage}
            onChange={handleLeverageChange}
            disabled={!walletId || !symbol || hasOpenPosition}
          />
          {hasOpenPosition && (
            <Text fontSize="2xs" color="orange.fg" mt={2} textAlign="center">
              {t('futures.leverageLockedPosition')}
            </Text>
          )}
        </Box>
      </Popover>
    </Box>
  );
});

LeveragePopover.displayName = 'LeveragePopover';
