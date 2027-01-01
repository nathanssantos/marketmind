import { useIndicatorStore, type IndicatorInstance } from '@renderer/store/indicatorStore';

const instancesOfPanel = (instances: IndicatorInstance[], panelId: string | undefined): IndicatorInstance[] =>
  panelId === undefined ? instances : instances.filter((instance) => instance.panelId === panelId);

export const followInstancesOfPanel = (panelId: string | undefined, apply: (instances: IndicatorInstance[]) => void): (() => void) => {
  apply(instancesOfPanel(useIndicatorStore.getState().instances, panelId));
  return useIndicatorStore.subscribe(({ instances }) => apply(instancesOfPanel(instances, panelId)));
};
