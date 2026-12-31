import { CHART_CONFIG } from '@shared/constants/chartConfig';
import { useEffect, type ReactElement } from 'react';
import { KeyboardShortcutDispatcher } from './components/KeyboardShortcutDispatcher';
import { KeyboardShortcutHelpDialog } from './components/Help/KeyboardShortcutHelpDialog';
import { PreferencesHydrator } from './components/PreferencesHydrator';
import { useGlobalKeyboardShortcuts } from './hooks/useGlobalKeyboardShortcuts';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';

import { PinnedControlsProvider } from './components/Chart/PinnedControlsContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MainLayout } from './components/Layout/MainLayout';
import { UpdateNotification } from './components/Update/UpdateNotification';
import { TradingSyncProviders } from './context/TradingSyncProviders';
import { trpc } from './utils/trpc';
import { useCustomSymbolsOnSpot } from './hooks/useCustomSymbolsOnSpot';
import { useLayoutSync } from './hooks/useLayoutSync';

import { useOrderNotifications } from './hooks/useOrderNotifications';
import { useSetupToasts } from './hooks/useSetupToasts';
import { useAutoActivateDefaultIndicators } from './hooks/useAutoActivateDefaultIndicators';
import { useChartPref } from './store/preferencesStore';
import { useCurrencyAutoRefresh } from './store/currencyStore';
import { setToasterNavigateToSymbol } from './utils/toaster';
import { ToastShelf } from './components/Toast/ToastShelf';

function App(): ReactElement {
  return (
    <ErrorBoundary>
      <PreferencesHydrator>
        <ToastShelf />
        <KeyboardShortcutDispatcher />
        <KeyboardShortcutHelpDialog />
        <GlobalShortcuts />
        <PinnedControlsProvider>
          <TradingSyncProviders>
            <AppContent />
          </TradingSyncProviders>
        </PinnedControlsProvider>
      </PreferencesHydrator>
    </ErrorBoundary>
  );
}

function GlobalShortcuts(): null {
  useGlobalKeyboardShortcuts();
  return null;
}

function AppContent(): ReactElement {
  const utils = trpc.useUtils();

  useEffect(() => {
    void Promise.all([
      utils.wallet.list.prefetch(),
      utils.tradingProfiles.list.prefetch(),
    ]);
  }, [utils]);

  useCurrencyAutoRefresh();
  useOrderNotifications();
  useSetupToasts();
  useCustomSymbolsOnSpot();
  useAutoActivateDefaultIndicators();

  const [advancedConfig, setAdvancedConfig] = useChartPref<ChartAppearanceConfig>('advancedConfig', {
    rightMargin: CHART_CONFIG.CHART_RIGHT_MARGIN,
    volumeHeightRatio: CHART_CONFIG.VOLUME_HEIGHT_RATIO,
    klineSpacing: CHART_CONFIG.KLINE_SPACING,
    klineWickWidth: CHART_CONFIG.KLINE_WICK_WIDTH,
    gridLineWidth: CHART_CONFIG.GRID_LINE_WIDTH,
    currentPriceLineWidth: CHART_CONFIG.CURRENT_PRICE_LINE_WIDTH,
    currentPriceLineStyle: CHART_CONFIG.CURRENT_PRICE_LINE_STYLE,
    paddingTop: CHART_CONFIG.CANVAS_PADDING_TOP,
    paddingBottom: CHART_CONFIG.CANVAS_PADDING_BOTTOM,
    paddingLeft: CHART_CONFIG.CANVAS_PADDING_LEFT,
    paddingRight: CHART_CONFIG.CANVAS_PADDING_RIGHT,
  });

  const {
    effectiveSymbol,
    effectiveMarketType,
    effectiveTimeframe,
    handleSymbolChange,
    handleTimeframeChange,
    handleChartTypeChange,
    handleMarketTypeChange,
  } = useLayoutSync();

  useEffect(() => {
    setToasterNavigateToSymbol(handleSymbolChange);
    return () => setToasterNavigateToSymbol(null);
  }, [handleSymbolChange]);

  return (
    <>
      <MainLayout
        advancedConfig={advancedConfig}
        onAdvancedConfigChange={setAdvancedConfig}
        symbol={effectiveSymbol}
        marketType={effectiveMarketType}
        onMarketTypeChange={handleMarketTypeChange}
        timeframe={effectiveTimeframe}
        onChartTypeChange={handleChartTypeChange}
        onSymbolChange={handleSymbolChange}
        onTimeframeChange={handleTimeframeChange}
        onNavigateToSymbol={handleSymbolChange}
      />

      <UpdateNotification />
    </>
  );
}

export default App;
