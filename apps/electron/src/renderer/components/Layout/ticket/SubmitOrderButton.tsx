import { Box, Text } from '@chakra-ui/react';
import { Badge, Button, TooltipWrapper } from '@renderer/components/ui';
import { formatChartPrice } from '@renderer/utils/formatters';
import type { PositionEffect } from '@renderer/utils/sizeAgainstPosition';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { OrderSide } from './ticketOrder';
import type { TicketOrder } from './useTicketOrder';

const UNKNOWN = '—';

interface SubmitOrderButtonProps {
  order: TicketOrder;
  side: OrderSide;
  sideWord: string;
  price: number | null;
  isPaperWallet: boolean | null;
  isSending: boolean;
  onSubmit: () => void;
}

const WalletKindBadge = ({ isPaper }: { isPaper: boolean }): ReactElement => {
  const { t } = useTranslation();
  return (
    <Badge position="absolute" top="2px" right="4px" size="xs" variant="subtle" colorPalette={isPaper ? 'blue' : 'orange'}>
      {isPaper ? t('chart.quickTrade.paper') : t('chart.quickTrade.live')}
    </Badge>
  );
};

export const SubmitOrderButton = ({ order, side, sideWord, price, isPaperWallet, isSending, onSubmit }: SubmitOrderButtonProps): ReactElement => {
  const { t } = useTranslation();
  const { blockReason, quantityNumber, openPosition, baseAsset } = order;
  const quantity = `${quantityNumber > 0 ? order.quantity : UNKNOWN} ${baseAsset}`;

  const labels: Record<PositionEffect, () => string> = {
    OPEN: () => t('chart.quickTrade.action.open', { side: sideWord, quantity, price: price === null ? UNKNOWN : formatChartPrice(price) }),
    CLOSE: () => t('chart.quickTrade.action.close', { quantity }),
    REDUCE: () => t('chart.quickTrade.action.reduce', { quantity }),
    REVERSE: () => {
      const opened = openPosition ? formatChartPrice(Math.abs(quantityNumber - openPosition.quantity)) : UNKNOWN;
      return t('chart.quickTrade.action.reverse', { side: sideWord, quantity: `${opened} ${baseAsset}` });
    },
  };

  return (
    <TooltipWrapper label={blockReason ?? ''} isDisabled={!blockReason} showArrow>
      <Box cursor={blockReason ? 'not-allowed' : undefined} data-testid="trade-ticket-submit-area">
        <Button
          size="sm" h="36px" w="100%" colorPalette={side === 'BUY' ? 'green' : 'red'} variant="solid"
          onClick={onSubmit}
          loading={isSending}
          disabled={!!blockReason}
          pointerEvents={blockReason ? 'none' : undefined}
          aria-description={blockReason ?? undefined}
          position="relative"
          data-testid="trade-ticket-submit"
        >
          <Text fontSize="xs" fontWeight="bold">{labels[order.effect]()}</Text>
          {isPaperWallet !== null && <WalletKindBadge isPaper={isPaperWallet} />}
        </Button>
      </Box>
    </TooltipWrapper>
  );
};
