import { Box, Flex, Spinner, Stack, Text } from '@chakra-ui/react';
import { Badge, IconButton, Separator, TooltipWrapper } from '@renderer/components/ui';
import { useBackendAnalytics, type BackendAnalytics } from '@renderer/hooks/useBackendAnalytics';
import { useSpotHoldingsValue } from '@renderer/hooks/useSpotHoldingsValue';
import { formatAmount, formatCurrencyAmount, formatRatio, formatSignedAmount } from '@renderer/utils/currencyFormatter';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChartBar, LuHistory, LuRefreshCw, LuShieldCheck, LuTrash2 } from 'react-icons/lu';
import { OptionsMenu, type MenuOption } from './OptionsMenu';
import { formatPnlWithPercent } from './positionFormat';
import { ValueRow } from './ValueRow';
import type { WalletView } from './walletView';

interface WalletCardProps {
  wallet: WalletView;
  isActive: boolean;
  onDelete: () => void;
  onViewPerformance: () => void;
  onSync: () => void;
  onFullResync: () => void;
  onRunAudit: () => void;
  isDeleting: boolean;
  isSyncing: boolean;
}

type Performance = NonNullable<BackendAnalytics['performance']>;

const TYPE_BADGES: Record<WalletView['walletType'], { icon: string; colorPalette: string }> = {
  testnet: { icon: '🧪', colorPalette: 'yellow' },
  live: { icon: '🔴', colorPalette: 'red' },
  paper: { icon: '📝', colorPalette: 'green' },
};

const MINUTES_PER_HOUR = 60;

const resultColor = (value: number): string => (value >= 0 ? 'trading.profit' : 'trading.loss');

const formatDuration = (hours: number): string =>
  hours < 1 ? `${(hours * MINUTES_PER_HOUR).toFixed(0)}m` : `${hours.toFixed(1)}h`;

const WalletBalances = ({ wallet }: { wallet: WalletView }): ReactElement => {
  const { t } = useTranslation();
  const spotHoldingsValue = useSpotHoldingsValue(wallet);
  const showsFreeBalance = isBinanceSpotAccount(wallet);
  const balance = showsFreeBalance ? wallet.walletBalance + spotHoldingsValue : wallet.balance;
  const netDeposits = wallet.totalDeposits - wallet.totalWithdrawals;

  return (
    <>
      <ValueRow label={t('trading.wallets.balance')} usdtValue={balance}>
        <Text fontWeight="medium">{formatCurrencyAmount(balance, wallet.currency)}</Text>
      </ValueRow>
      {showsFreeBalance && (
        <ValueRow label={t('trading.wallets.freeBalance', { currency: wallet.currency })} usdtValue={wallet.balance}>
          <Text>{formatCurrencyAmount(wallet.balance, wallet.currency)}</Text>
        </ValueRow>
      )}
      <ValueRow label={t('trading.wallets.initialBalance')} usdtValue={wallet.initialBalance}>
        <Text>{formatCurrencyAmount(wallet.initialBalance, wallet.currency)}</Text>
      </ValueRow>
      {netDeposits !== 0 && (
        <ValueRow label={t('trading.wallets.netDeposits')} usdtValue={netDeposits}>
          <Text color={netDeposits > 0 ? 'blue.fg' : 'orange.fg'}>{formatSignedAmount(netDeposits)}</Text>
        </ValueRow>
      )}
    </>
  );
};

const WalletResult = ({ performance }: { performance: Performance | undefined }): ReactElement => {
  const { t } = useTranslation();
  const { totalFees, totalFunding, grossPnL, netPnL, totalReturn } = performance
    ?? { totalFees: 0, totalFunding: 0, grossPnL: 0, netPnL: 0, totalReturn: 0 };
  const hasBreakdown = grossPnL !== 0 || totalFees !== 0 || totalFunding !== 0;

  return (
    <>
      {hasBreakdown && (
        <ValueRow label={t('trading.analytics.performance.grossPnL')}>
          <Text color={resultColor(grossPnL)}>{formatSignedAmount(grossPnL)}</Text>
        </ValueRow>
      )}
      {totalFees !== 0 && (
        <ValueRow label={t('trading.analytics.performance.fees')}>
          <Text color="fg">{formatAmount(totalFees)}</Text>
        </ValueRow>
      )}
      {totalFunding !== 0 && (
        <ValueRow label={t('trading.analytics.performance.funding')}>
          <Text color={resultColor(totalFunding)}>{formatSignedAmount(totalFunding)}</Text>
        </ValueRow>
      )}
      <ValueRow label={t('trading.wallets.netPnL')} usdtValue={netPnL}>
        <Text color={resultColor(netPnL)} fontWeight="medium">{formatPnlWithPercent(netPnL, totalReturn)}</Text>
      </ValueRow>
    </>
  );
};

const WalletTradeStats = ({ performance }: { performance: Performance }): ReactElement => {
  const { t } = useTranslation();
  const { totalTrades, winRate, maxDrawdown, profitFactor, avgTradeDurationHours } = performance;

  return (
    <>
      <Separator my={1} />
      <ValueRow label={t('trading.analytics.performance.totalTrades')}>
        <Text>{totalTrades.toLocaleString()}</Text>
      </ValueRow>
      <ValueRow label={t('trading.analytics.performance.winRate')}>
        <Text>{winRate.toFixed(2)}%</Text>
      </ValueRow>
      {maxDrawdown > 0 && (
        <ValueRow label={t('trading.analytics.performance.maxDrawdown')}>
          <Text color="trading.loss">-{maxDrawdown.toFixed(2)}%</Text>
        </ValueRow>
      )}
      {profitFactor !== 0 && (
        <ValueRow label={t('trading.analytics.performance.profitFactor')}>
          <Text>{formatRatio(profitFactor)}</Text>
        </ValueRow>
      )}
      {avgTradeDurationHours > 0 && (
        <ValueRow label={t('analytics.avgDuration')}>
          <Text>{formatDuration(avgTradeDurationHours)}</Text>
        </ValueRow>
      )}
    </>
  );
};

export const WalletCard = ({
  wallet,
  isActive,
  onDelete,
  onViewPerformance,
  onSync,
  onFullResync,
  onRunAudit,
  isDeleting,
  isSyncing,
}: WalletCardProps): ReactElement => {
  const { t } = useTranslation();
  const { performance } = useBackendAnalytics(wallet.id, 'all');
  const typeBadge = TYPE_BADGES[wallet.walletType];
  const canSync = wallet.walletType !== 'paper';

  const exchangeOptions: MenuOption[] = [
    {
      value: 'backfill',
      label: t('trading.wallets.backfillHistory'),
      icon: <LuHistory />,
      onSelect: onFullResync,
      isDisabled: isSyncing,
    },
    {
      value: 'audit',
      label: t('trading.wallets.runFullAudit'),
      icon: <LuShieldCheck />,
      onSelect: onRunAudit,
      isDisabled: isSyncing,
    },
  ];

  const options: MenuOption[] = [
    { value: 'performance', label: t('trading.wallets.viewPerformance'), icon: <LuChartBar />, onSelect: onViewPerformance },
    ...(canSync ? exchangeOptions : []),
    {
      value: 'delete',
      label: t('trading.wallets.delete'),
      icon: <LuTrash2 />,
      onSelect: onDelete,
      isDestructive: true,
      isDisabled: isDeleting,
    },
  ];

  return (
    <Box
      p={3}
      bg={isActive ? 'accent.solid/10' : 'bg.muted'}
      borderRadius="md"
      borderWidth={isActive ? '1px' : 0}
      borderColor={isActive ? 'accent.solid' : 'transparent'}
    >
      <Flex justify="space-between" align="center" mb={2}>
        <Flex align="center" gap={2}>
          <Text fontWeight="bold" fontSize="sm">
            {wallet.name}
          </Text>
          <Badge size="xs" colorPalette={typeBadge.colorPalette} variant="subtle" px={2}>
            {typeBadge.icon} {t(`trading.wallets.typeBadge.${wallet.walletType}`)}
          </Badge>
        </Flex>
        <Flex align="center" gap={1}>
          {canSync && (
            <TooltipWrapper label={t('trading.wallets.syncBalance')}>
              <IconButton
                size="2xs"
                variant="ghost"
                aria-label={t('trading.wallets.syncBalance')}
                onClick={(e) => {
                  e.stopPropagation();
                  onSync();
                }}
                disabled={isSyncing}
              >
                {isSyncing ? <Spinner size="xs" /> : <LuRefreshCw />}
              </IconButton>
            </TooltipWrapper>
          )}
          <OptionsMenu
            id={`wallet-menu-${wallet.id}`}
            label={t('trading.wallets.options')}
            minW="180px"
            isDisabled={isDeleting}
            options={options}
          />
        </Flex>
      </Flex>

      <Stack gap={1} fontSize="xs">
        <WalletBalances wallet={wallet} />
        <WalletResult performance={performance} />
        {performance && performance.totalTrades > 0 && <WalletTradeStats performance={performance} />}
      </Stack>
    </Box>
  );
};
