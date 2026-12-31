import type { IndicatorParamValue } from '@marketmind/trading-core';
import { create } from 'zustand';
import { createUniqueId } from '../utils/uniqueId';
import { savePreferenceOnceHydrated } from './savePreference';

export interface IndicatorInstance {
  id: string;
  userIndicatorId: string;
  catalogType: string;
  params: Record<string, IndicatorParamValue>;
  visible: boolean;
  paneId?: string;
  panelId?: string;
  zIndex?: number;
}

const saveInstances = (instances: IndicatorInstance[]): void =>
  savePreferenceOnceHydrated('chart', 'indicatorInstances', instances);

interface IndicatorState {
  instances: IndicatorInstance[];

  hydrate: (data: { instances?: unknown }) => void;

  addInstance: (input: Omit<IndicatorInstance, 'id'>) => string;
  removeInstance: (id: string) => void;
  removeInstancesByUserIndicatorId: (userIndicatorId: string, panelId?: string) => void;
  updateInstance: (id: string, patch: Partial<Omit<IndicatorInstance, 'id'>>) => void;
  toggleInstanceVisible: (id: string) => void;
}

const sanitizeInstance = (raw: unknown): IndicatorInstance | null => {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<IndicatorInstance>;
  if (typeof candidate.userIndicatorId !== 'string') return null;
  if (typeof candidate.catalogType !== 'string') return null;
  if (!candidate.params || typeof candidate.params !== 'object') return null;
  return {
    id: typeof candidate.id === 'string' && candidate.id.length > 0 ? candidate.id : createUniqueId(),
    userIndicatorId: candidate.userIndicatorId,
    catalogType: candidate.catalogType,
    params: candidate.params,
    visible: candidate.visible !== false,
    paneId: typeof candidate.paneId === 'string' ? candidate.paneId : undefined,
    panelId: typeof candidate.panelId === 'string' ? candidate.panelId : undefined,
    zIndex: typeof candidate.zIndex === 'number' ? candidate.zIndex : undefined,
  };
};

const sanitizeInstances = (raw: unknown): IndicatorInstance[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(sanitizeInstance)
    .filter((inst): inst is IndicatorInstance => inst !== null);
};

export const useIndicatorStore = create<IndicatorState>()((set) => ({
  instances: [],

  hydrate: (data) => {
    if (data.instances === undefined) return;
    set({ instances: sanitizeInstances(data.instances) });
  },

  addInstance: (input) => {
    const id = createUniqueId();
    const next: IndicatorInstance = {
      id,
      userIndicatorId: input.userIndicatorId,
      catalogType: input.catalogType,
      params: { ...input.params },
      visible: input.visible,
      paneId: input.paneId,
      panelId: input.panelId,
      zIndex: input.zIndex,
    };
    set((state) => {
      const instances = [...state.instances, next];
      saveInstances(instances);
      return { instances };
    });
    return id;
  },

  removeInstance: (id) =>
    set((state) => {
      const instances = state.instances.filter((inst) => inst.id !== id);
      if (instances.length === state.instances.length) return state;
      saveInstances(instances);
      return { instances };
    }),

  removeInstancesByUserIndicatorId: (userIndicatorId, panelId) =>
    set((state) => {
      const instances = state.instances.filter((inst) => {
        if (inst.userIndicatorId !== userIndicatorId) return true;
        if (panelId !== undefined && inst.panelId !== panelId) return true;
        return false;
      });
      if (instances.length === state.instances.length) return state;
      saveInstances(instances);
      return { instances };
    }),

  updateInstance: (id, patch) =>
    set((state) => {
      if (!state.instances.some((inst) => inst.id === id)) return state;
      const instances = state.instances.map((inst) => (inst.id === id
        ? { ...inst, ...patch, id, params: patch.params ? { ...inst.params, ...patch.params } : inst.params }
        : inst));
      saveInstances(instances);
      return { instances };
    }),

  toggleInstanceVisible: (id) =>
    set((state) => {
      if (!state.instances.some((inst) => inst.id === id)) return state;
      const instances = state.instances.map((inst) => (inst.id === id ? { ...inst, visible: !inst.visible } : inst));
      saveInstances(instances);
      return { instances };
    }),
}));
