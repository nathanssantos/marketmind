import { Box, Flex } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { Badge, TooltipWrapper } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuBot } from 'react-icons/lu';
import { StrategyInfoPopover } from './StrategyInfoPopover';

export const SideBadge = ({ isLong }: { isLong: boolean }): ReactElement => {
  const { t } = useTranslation();
  return (
    <Badge colorPalette={isLong ? 'green' : 'red'} size="xs">
      {t(isLong ? 'trading.ticket.long' : 'trading.ticket.short')}
    </Badge>
  );
};

export const FuturesBadge = (): ReactElement => {
  const { t } = useTranslation();
  return <Badge colorPalette="orange" size="xs">{t('trading.badges.futures')}</Badge>;
};

export const MarketTypeBadge = ({ marketType }: { marketType?: MarketType }): ReactElement => {
  const { t } = useTranslation();
  if (marketType === 'FUTURES') return <FuturesBadge />;
  return <Badge colorPalette="gray" size="xs">{t('trading.badges.spot')}</Badge>;
};

export const LeverageBadge = ({ leverage }: { leverage: number }): ReactElement | null =>
  leverage > 1 ? <Badge colorPalette="purple" size="xs">{leverage}x</Badge> : null;

export const EntriesBadge = ({ count }: { count: number }): ReactElement | null => {
  const { t } = useTranslation();
  if (count <= 1) return null;
  return <Badge colorPalette="yellow" size="xs">{t('trading.portfolio.entriesCount', { count })}</Badge>;
};

export const AutoTradeBadge = (): ReactElement => {
  const { t } = useTranslation();
  return (
    <Badge colorPalette="blue" size="xs">
      <Flex align="center" gap={1}>
        <LuBot size={10} />
        {t('trading.badges.auto')}
      </Flex>
    </Badge>
  );
};

export const AutoTradeIcon = (): ReactElement => {
  const { t } = useTranslation();
  return (
    <TooltipWrapper label={t('trading.orders.autoTrade')} showArrow>
      <Box color="blue.fg"><LuBot size={14} /></Box>
    </TooltipWrapper>
  );
};

interface SetupBadgeProps {
  label: string;
  autoTrade?: { executionId: string; symbol: string };
}

export const SetupBadge = ({ label, autoTrade }: SetupBadgeProps): ReactElement => {
  const badge = <Badge colorPalette="purple" size="xs">{label}</Badge>;
  return autoTrade ? <StrategyInfoPopover {...autoTrade}>{badge}</StrategyInfoPopover> : badge;
};
