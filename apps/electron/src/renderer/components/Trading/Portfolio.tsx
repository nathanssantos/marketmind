import { Box, Flex, Spinner, Stack, Text } from '@chakra-ui/react';
import { Callout, EmptyState, IconButton, TooltipWrapper } from '@renderer/components/ui';
import { BrlValue } from '@renderer/components/BrlValue';
import { useBackendWallet } from '@renderer/hooks/useBackendWallet';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { formatWalletCurrency } from '@renderer/utils/currencyFormatter';
import { memo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuRefreshCw } from 'react-icons/lu';
import { PortfolioSummary } from './PortfolioSummary';
import { formatPnlWithPercent } from './positionFormat';
import { usePortfolioData, type PortfolioWallet } from './usePortfolioData';
import type { TodayPnl } from './useTodayPnl';

const SyncBalanceButton = ({ walletId }: { walletId: string }): ReactElement => {
  const { t } = useTranslation();
  const { syncBalance, syncTransfers } = useBackendWallet();
  const [isSyncing, setIsSyncing] = useState(false);

  const handleSyncBalance = async (): Promise<void> => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      await Promise.all([syncBalance(walletId), syncTransfers(walletId)]);
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <TooltipWrapper label={t('trading.wallets.syncBalance')}>
      <IconButton
        size="2xs"
        variant="ghost"
        aria-label={t('trading.wallets.syncBalance')}
        onClick={() => { void handleSyncBalance(); }}
        disabled={isSyncing}
      >
        {isSyncing ? <Spinner size="xs" /> : <LuRefreshCw />}
      </IconButton>
    </TooltipWrapper>
  );
};

const TodayPnlAmount = ({ todayPnl, wallet }: { todayPnl: TodayPnl | undefined; wallet: PortfolioWallet }): ReactElement => {
  if (!todayPnl) {
    return <Text fontWeight="medium" color="fg.muted">{formatWalletCurrency(0, wallet.currency)}</Text>;
  }

  const { pnl, pnlPercent } = todayPnl;
  const percentOfBalance = wallet.walletBalance > 0 ? (pnl / wallet.walletBalance) * 100 : pnlPercent;
  return (
    <Text fontWeight="medium" color={pnl >= 0 ? 'trading.profit' : 'trading.loss'}>
      {formatPnlWithPercent(pnl, percentOfBalance)}
    </Text>
  );
};

const PortfolioComponent = () => {
  if (perfMonitor.isEnabled()) perfMonitor.recordComponentRender('Portfolio');
  const { t } = useTranslation();

  const {
    activeWallet,
    positions,
    totalPnL,
    todayPnl,
    effectiveCapital,
    stopProtectedPnl,
    tpProjectedProfit,
    totalExposure,
    totalMargin,
    totalFees,
    totalFunding,
    hasLeverage,
  } = usePortfolioData();

  if (!activeWallet) {
    return (
      <Stack gap={1} px={1} flex={1} minH={0}>
        <Callout tone="warning" compact>
          {t('trading.portfolio.noWallet')}
        </Callout>
      </Stack>
    );
  }

  return (
    <Stack gap={1} px={1} flex={1} minH={0}>
      <Flex justify="space-between" align="center" fontSize="xs" flexShrink={0}>
        <Stack gap={0}>
          <Text color="fg.muted" fontWeight="medium">{t('trading.portfolio.dailyPnl')}</Text>
          <Text color="fg.muted" fontSize="2xs">{t('analytics.tradeCount', { count: todayPnl?.tradesCount ?? 0 })}</Text>
        </Stack>
        <Flex align="center" gap={2}>
          {activeWallet.walletType !== 'paper' && <SyncBalanceButton walletId={activeWallet.id} />}
          <Stack gap={0} align="flex-end">
            <TodayPnlAmount todayPnl={todayPnl} wallet={activeWallet} />
            <BrlValue usdtValue={todayPnl?.pnl ?? 0} />
          </Stack>
        </Flex>
      </Flex>

      {positions.length === 0 ? (
        <EmptyState size="sm" title={t('trading.portfolio.empty')} />
      ) : (
        <>
          <Box h="1px" w="100%" bg="fg.muted" opacity={0.2} flexShrink={0} />
          <PortfolioSummary
            positionsCount={positions.length}
            totalPnL={totalPnL}
            totalExposure={totalExposure}
            totalMargin={totalMargin}
            totalFees={totalFees}
            totalFunding={totalFunding}
            hasLeverage={hasLeverage}
            walletBalance={activeWallet.walletBalance}
            currency={activeWallet.currency}
            effectiveCapital={effectiveCapital}
            stopProtectedPnl={stopProtectedPnl}
            tpProjectedProfit={tpProjectedProfit}
          />
        </>
      )}
    </Stack>
  );
};

export const Portfolio = memo(PortfolioComponent);
