import { Flex, Text, type TextProps } from '@chakra-ui/react';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { DirectionBadge } from './DirectionBadge';
import type { QuickStart } from './useQuickStart';

interface QuickStartHeadingProps {
  quickStart: QuickStart;
  fontWeight: TextProps['fontWeight'];
}

export const QuickStartHeading = ({ quickStart, fontWeight }: QuickStartHeadingProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Flex justify="space-between" align="center">
      <Text fontSize="sm" fontWeight={fontWeight}>
        {t('tradingProfiles.dynamicSelection.quickStartTitle')}
      </Text>
      <DirectionBadge
        directionMode={quickStart.directionMode}
        btcTrendStatus={quickStart.btcTrendStatus}
        showBtcTrend={quickStart.followsBtcTrend}
        skippedTrendCount={quickStart.skippedTrendCount}
      />
    </Flex>
  );
};
