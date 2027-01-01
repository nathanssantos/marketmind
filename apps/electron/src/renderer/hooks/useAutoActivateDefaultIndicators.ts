import { useUserIndicators } from '@renderer/hooks/useUserIndicators';
import { useIndicatorStore } from '@renderer/store/indicatorStore';
import { useChartPref } from '@renderer/store/preferencesStore';
import { DEFAULT_LAYOUT_SEED } from '@renderer/store/seed/defaultLayoutSeed';
import { useEffect } from 'react';

export const useAutoActivateDefaultIndicators = (): void => {
  const { indicators, isLoading } = useUserIndicators();
  const [defaultsAutoActivated, setDefaultsAutoActivated] = useChartPref<boolean>(
    'defaultsAutoActivated',
    false,
  );

  useEffect(() => {
    if (defaultsAutoActivated) return;
    if (isLoading) return;
    if (indicators.length === 0) return;

    const store = useIndicatorStore.getState();
    if (store.instances.length > 0) {
      setDefaultsAutoActivated(true);
      return;
    }

    const labelToUi = new Map(indicators.map((ui) => [ui.label, ui]));
    for (const binding of DEFAULT_LAYOUT_SEED.indicatorBindings) {
      const ui = labelToUi.get(binding.label);
      if (!ui) continue;
      store.addInstance({
        userIndicatorId: ui.id,
        catalogType: binding.catalogType,
        params: binding.params,
        visible: binding.visible,
        panelId: binding.panelId,
      });
    }
    setDefaultsAutoActivated(true);
  }, [defaultsAutoActivated, isLoading, indicators, setDefaultsAutoActivated]);
};
