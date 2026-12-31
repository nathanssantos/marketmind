import { Box, Flex, HStack, Stack, Text, VStack } from '@chakra-ui/react';
import { REG_T_INITIAL_MARGIN, REG_T_MAINTENANCE_MARGIN } from '@marketmind/types';
import { Badge, Callout, FormSection, RecordRow, TooltipWrapper } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPercent, LuShield, LuTrendingUp } from 'react-icons/lu';

export interface MarginRequirements {
  initialMargin: number;
  maintenanceMargin: number;
  buyingPower: number;
  equity: number;
  marginUsed: number;
  availableMargin: number;
}

interface MarginImpact {
  initialRequired: number;
  maintenanceRequired: number;
  newBuyingPower: number;
  newMarginUsed: number;
  isSafe: boolean;
  warningMessage?: string;
}

const USAGE_LEVELS = [
  { below: 0.5, palette: 'green' },
  { below: 0.7, palette: 'yellow' },
  { below: 0.85, palette: 'orange' },
] as const;

const FULL_USAGE_PALETTE = 'red';

const USD_FORMAT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const formatPercent = (ratio: number): string => `${(ratio * 100).toFixed(1)}%`;

const usagePalette = (marginUsed: number, equity: number): string => {
  const usage = marginUsed / equity;
  return USAGE_LEVELS.find(({ below }) => usage < below)?.palette ?? FULL_USAGE_PALETTE;
};

interface AmountRowProps {
  label: string;
  amount: number;
  color?: string;
}

const AmountRow = ({ label, amount, color }: AmountRowProps): ReactElement => (
  <Flex justify="space-between" fontSize="2xs">
    <Text color="fg.muted">{label}</Text>
    <Text fontWeight="medium" color={color}>{USD_FORMAT.format(amount)}</Text>
  </Flex>
);

interface RegulationRowProps {
  label: string;
  tooltip: string;
  ratio: number;
}

const RegulationRow = ({ label, tooltip, ratio }: RegulationRowProps): ReactElement => (
  <Flex justify="space-between" fontSize="2xs">
    <TooltipWrapper label={tooltip} showArrow>
      <Flex align="center" gap={1} cursor="help">
        <LuPercent size={10} />
        <Text color="fg.muted">{label}</Text>
      </Flex>
    </TooltipWrapper>
    <Text>{formatPercent(ratio)}</Text>
  </Flex>
);

const OrderImpact = ({ impact }: { impact: MarginImpact }): ReactElement => {
  const { t } = useTranslation();

  return (
    <FormSection
      title={
        <HStack gap={2}>
          <LuTrendingUp size={12} />
          <span>{t('marginInfo.orderImpact')}</span>
        </HStack>
      }
    >
      <VStack gap={2} align="stretch">
        <AmountRow label={t('marginInfo.requiredInitial')} amount={impact.initialRequired} color="orange.fg" />
        <AmountRow
          label={t('marginInfo.newBuyingPower')}
          amount={impact.newBuyingPower}
          color={impact.isSafe ? 'trading.profit' : 'trading.loss'}
        />
        {!impact.isSafe && impact.warningMessage && (
          <Callout tone="danger" compact>
            {impact.warningMessage}
          </Callout>
        )}
      </VStack>
    </FormSection>
  );
};

interface MarginInfoPanelProps {
  requirements: MarginRequirements;
  impact?: MarginImpact;
  show?: boolean;
}

export const MarginInfoPanel = ({ requirements, impact, show = true }: MarginInfoPanelProps): ReactElement | null => {
  const { t } = useTranslation();
  const { buyingPower, equity, marginUsed, availableMargin } = requirements;

  if (!show) return null;

  return (
    <RecordRow density="card">
      <Stack gap={4}>
        <FormSection
          title={
            <HStack gap={2}>
              <LuShield size={14} />
              <span>{t('marginInfo.title')}</span>
            </HStack>
          }
          action={
            <Badge size="xs" colorPalette={usagePalette(marginUsed, equity)} variant="subtle">
              {formatPercent(equity === 0 ? 0 : marginUsed / equity)} {t('marginInfo.used')}
            </Badge>
          }
        >
          <VStack gap={2} align="stretch">
            <AmountRow label={t('marginInfo.buyingPower')} amount={buyingPower} color="trading.profit" />
            <AmountRow label={t('marginInfo.equity')} amount={equity} />
            <AmountRow label={t('marginInfo.marginUsed')} amount={marginUsed} />
            <AmountRow label={t('marginInfo.availableMargin')} amount={availableMargin} />

            <Box h="1px" bg="border" my={1} />

            <RegulationRow
              label={t('marginInfo.initialMargin')}
              tooltip={t('marginInfo.initialMarginTooltip')}
              ratio={REG_T_INITIAL_MARGIN}
            />
            <RegulationRow
              label={t('marginInfo.maintenanceMargin')}
              tooltip={t('marginInfo.maintenanceMarginTooltip')}
              ratio={REG_T_MAINTENANCE_MARGIN}
            />
          </VStack>
        </FormSection>

        {impact && <OrderImpact impact={impact} />}
      </Stack>
    </RecordRow>
  );
};
