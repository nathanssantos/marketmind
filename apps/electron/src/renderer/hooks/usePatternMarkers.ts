import type { Kline } from '@marketmind/types';
import {
  compilePattern,
  detectPatterns,
  type CompiledPattern,
  type PatternDefinition,
  type PatternHit,
} from '@marketmind/trading-core';
import { useMemo } from 'react';
import { useUserPatterns } from './useUserPatterns';
import { usePatternStore } from '../store/patternStore';

const compiledOrNothing = (definition: PatternDefinition): CompiledPattern[] => {
  try {
    return [compilePattern(definition)];
  } catch {
    return [];
  }
};

export const usePatternMarkers = (panelId: string | undefined, klines: Kline[]): PatternHit[] => {
  const { patterns } = useUserPatterns();
  const enabledIds = usePatternStore((s) => (panelId ? s.enabledIdsByPanelId[panelId] : undefined));

  const compiled = useMemo((): CompiledPattern[] => {
    const enabled = new Set(enabledIds);
    return patterns.filter(({ id }) => enabled.has(id)).flatMap(({ definition }) => compiledOrNothing(definition));
  }, [enabledIds, patterns]);

  return useMemo<PatternHit[]>(() => {
    if (compiled.length === 0 || klines.length < 2) return [];
    return detectPatterns(klines, compiled);
  }, [compiled, klines]);
};
