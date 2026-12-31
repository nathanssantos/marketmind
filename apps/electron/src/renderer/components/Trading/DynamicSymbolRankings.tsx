import { HStack } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { Button, DialogShell } from '@renderer/components/ui';
import {
  useBackendAutoTrading,
  useDynamicSymbolScores,
  useRotationHistory,
} from '@renderer/hooks/useBackendAutoTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuHistory, LuTrendingUp } from 'react-icons/lu';
import { RotationHistoryList } from './RotationHistoryList';
import { SymbolRankingsTable } from './SymbolRankingsTable';

interface DynamicSymbolRankingsProps {
  isOpen: boolean;
  onClose: () => void;
  marketType?: MarketType;
}

type TabType = 'rankings' | 'history';

const SYMBOLS_RANKED = 50;
const ROTATIONS_SHOWN = 10;

export const DynamicSymbolRankings = ({
  isOpen,
  onClose,
  marketType = 'FUTURES',
}: DynamicSymbolRankingsProps): ReactElement => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<TabType>('rankings');

  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id ?? '';

  const { symbolScores, isLoadingScores } = useDynamicSymbolScores(marketType, SYMBOLS_RANKED);
  const { watcherStatus } = useBackendAutoTrading(walletId);
  const { rotationHistory, isLoadingRotationHistory } = useRotationHistory(walletId, ROTATIONS_SHOWN);

  const activeSymbols = new Set((watcherStatus?.activeWatchers ?? []).map(({ symbol }) => symbol));

  return (
    <DialogShell
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={t('tradingProfiles.dynamicSelection.rankingsTitle')}
      hideFooter
    >
      <HStack>
        <Button
          size="sm"
          variant={activeTab === 'rankings' ? 'solid' : 'outline'}
          onClick={() => setActiveTab('rankings')}
        >
          <LuTrendingUp size={14} />
          {t('tradingProfiles.dynamicSelection.tabRankings')}
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'history' ? 'solid' : 'outline'}
          onClick={() => setActiveTab('history')}
        >
          <LuHistory size={14} />
          {t('tradingProfiles.dynamicSelection.tabHistory')}
        </Button>
      </HStack>

      {activeTab === 'rankings' && (
        <SymbolRankingsTable
          symbolScores={symbolScores}
          isLoading={isLoadingScores}
          activeSymbols={activeSymbols}
        />
      )}

      {activeTab === 'history' && (
        <RotationHistoryList
          rotationHistory={rotationHistory}
          isLoading={isLoadingRotationHistory}
        />
      )}
    </DialogShell>
  );
};
