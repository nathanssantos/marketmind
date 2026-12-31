import { useColorMode } from '@renderer/components/ui';
import { type ChartColors, getChartColors } from '@marketmind/tokens';
import { getPalette } from '@/renderer/constants/chartPalettes';
import { usePreferencesStore } from '@/renderer/store/preferencesStore';
import { useMemo } from 'react';

export type ChartThemeColors = ChartColors;

export const useChartColors = (): ChartThemeColors => {
  const { colorMode } = useColorMode();
  const paletteId = usePreferencesStore((s) => s.chart['chartColorPalette'] as string | undefined) ?? 'default';

  return useMemo(
    () => getChartColors(colorMode, paletteId === 'default' ? undefined : getPalette(paletteId, colorMode)),
    [colorMode, paletteId],
  );
};
