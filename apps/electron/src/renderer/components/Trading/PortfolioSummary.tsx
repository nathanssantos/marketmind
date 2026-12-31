import { Box, Stack, Text } from '@chakra-ui/react';
import { formatAmount, formatCurrencyAmount } from '@renderer/utils/currencyFormatter';
import { memo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { StopProtectedPnl, TpProjectedProfit } from './portfolioPositionMath';
import { formatPnlWithPercent } from './positionFormat';
import { ValueRow } from './ValueRow';

interface PortfolioSummaryProps {
  positionsCount: number;
  totalPnL: number;
  totalExposure: number;
  totalMargin: number;
  totalFees: number;
  totalFunding: number;
  hasLeverage: boolean;
  walletBalance: number;
  currency: string;
  effectiveCapital: number;
  stopProtectedPnl: StopProtectedPnl;
  tpProjectedProfit: TpProjectedProfit;
}

const signOf = (value: number): string => (value >= 0 ? '+' : '');
const resultColor = (value: number): string => (value >= 0 ? 'trading.profit' : 'trading.loss');
const percentOf = (part: number, whole: number): number => (part / whole) * 100;

const Divider = (): ReactElement => <Box h="1px" w="100%" bg="fg.muted" opacity={0.2} />;

interface ProjectionRowProps {
  label: string;
  total: number;
  currency: string;
  color: string;
  amountSign: string;
  percentSign: string;
  shares: { label: string; whole: number }[];
}

const ProjectionRow = ({ label, total, currency, color, amountSign, percentSign, shares }: ProjectionRowProps): ReactElement => (
  <>
    <Divider />
    <ValueRow label={label} usdtValue={total} keepsLabelWhole>
      <Text fontWeight="medium" color={color} textAlign="right">
        {amountSign}{formatCurrencyAmount(total, currency)}
      </Text>
      {shares.map((share) => (
        <Text key={share.label} color={color} textAlign="right">
          {share.whole > 0 ? `${percentSign}${percentOf(total, share.whole).toFixed(1)}` : '0.0'}% {share.label}
        </Text>
      ))}
    </ValueRow>
  </>
);

const PortfolioSummaryComponent = ({
  positionsCount,
  totalPnL,
  totalExposure,
  totalMargin,
  totalFees,
  totalFunding,
  hasLeverage,
  walletBalance,
  currency,
  effectiveCapital,
  stopProtectedPnl,
  tpProjectedProfit,
}: PortfolioSummaryProps) => {
  const { t } = useTranslation();

  const netPnL = totalPnL - totalFees + totalFunding;
  const netPnLPercent = totalMargin > 0 ? percentOf(netPnL, totalMargin) : 0;
  const netColor = resultColor(netPnL);

  return (
    <Stack gap={1} fontSize="xs" flex={1} minH={0}>
      <ValueRow label={t('trading.portfolio.totalExposure')} usdtValue={totalExposure}>
        <Text fontWeight="medium">
          {formatCurrencyAmount(totalExposure, currency)} ({percentOf(totalExposure, walletBalance).toFixed(1)}%)
        </Text>
      </ValueRow>
      {hasLeverage && (
        <>
          <Divider />
          <ValueRow label={t('trading.portfolio.margin')} usdtValue={totalMargin}>
            <Text color="fg.muted">
              {formatCurrencyAmount(totalMargin, currency)} ({percentOf(totalMargin, walletBalance).toFixed(1)}%)
            </Text>
          </ValueRow>
        </>
      )}
      <Divider />
      <ValueRow label={t('trading.portfolio.unrealizedPnL')} usdtValue={netPnL}>
        <Text fontWeight="medium" color={netColor}>{formatPnlWithPercent(netPnL, netPnLPercent)}</Text>
      </ValueRow>
      <Divider />
      <ValueRow label={t('trading.portfolio.pnlVsBalance')}>
        <Text fontWeight="medium" color={netColor}>
          {signOf(netPnL)}{effectiveCapital > 0 ? percentOf(netPnL, effectiveCapital).toFixed(2) : '0.00'}%
        </Text>
      </ValueRow>
      <Divider />
      <ValueRow label={t('trading.portfolio.tradeFees')} usdtValue={-totalFees}>
        <Text color="fg.muted">
          -{currency} {formatAmount(totalFees)} ({walletBalance > 0 ? percentOf(totalFees, walletBalance).toFixed(2) : '0.00'}%)
        </Text>
      </ValueRow>

      {stopProtectedPnl.positionsWithStops > 0 && (
        <ProjectionRow
          label={`${t('trading.portfolio.stopProtected')} (${stopProtectedPnl.positionsWithStops}/${positionsCount})`}
          total={stopProtectedPnl.total}
          currency={currency}
          color={resultColor(stopProtectedPnl.total)}
          amountSign={signOf(stopProtectedPnl.total)}
          percentSign={signOf(stopProtectedPnl.total)}
          shares={[
            { label: t('trading.portfolio.stopProtectedOfMargin'), whole: totalMargin },
            { label: t('trading.portfolio.stopProtectedOfBalance'), whole: walletBalance },
          ]}
        />
      )}
      {tpProjectedProfit.positionsWithTp > 0 && (
        <ProjectionRow
          label={`${t('trading.portfolio.tpProjected')} (${tpProjectedProfit.positionsWithTp}/${positionsCount})`}
          total={tpProjectedProfit.total}
          currency={currency}
          color="trading.profit"
          amountSign="+"
          percentSign=""
          shares={[
            { label: t('trading.portfolio.tpProjectedOfMargin'), whole: totalMargin },
            { label: t('trading.portfolio.tpProjectedOfBalance'), whole: walletBalance },
          ]}
        />
      )}
    </Stack>
  );
};

export const PortfolioSummary = memo(PortfolioSummaryComponent);
