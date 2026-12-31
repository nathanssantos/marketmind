import type { Kline } from '@marketmind/types';
import {
  compilePattern,
  detectPatterns,
  type CompiledPattern,
  type PatternHit,
} from '@marketmind/trading-core';
import { useMemo, useRef } from 'react';
import { useUserPatterns } from './useUserPatterns';
import { usePatternStore } from '../store/patternStore';

export const usePatternMarkers = (panelId: string | undefined, klines: Kline[]): PatternHit[] => {
  const { patterns } = useUserPatterns();
  const enabledIds = usePatternStore((s) => (panelId ? s.enabledIdsByPanelId[panelId] : undefined));

  const compiledRef = useRef<{ key: string; compiled: CompiledPattern[] }>({ key: '', compiled: [] });

  const compiled = useMemo<CompiledPattern[]>(() => {
    if (!panelId || !enabledIds || enabledIds.length === 0 || patterns.length === 0) return [];
    const enabledSet = new Set(enabledIds);
    const matched = patterns.filter((p) => enabledSet.has(p.id));
    const key = matched.map((p) => `${p.id}:${p.updatedAt instanceof Date ? p.updatedAt.toISOString() : p.updatedAt}`).join('|');
    if (key === compiledRef.current.key) return compiledRef.current.compiled;
    const next = matched
      .map((p) => {
        try { return compilePattern(p.definition); }
        catch { return null; }
      })
      .filter((c): c is CompiledPattern => c !== null);
    compiledRef.current = { key, compiled: next };
    return next;
  }, [panelId, enabledIds, patterns]);

  return useMemo<PatternHit[]>(() => {
    if (compiled.length === 0 || klines.length < 2) return [];
    return detectPatterns(klines, compiled);
  }, [compiled, klines]);
};
