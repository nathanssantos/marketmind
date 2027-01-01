import type { IndicatorParamValue, UserIndicator } from '@marketmind/trading-core';
import { INDICATOR_CATALOG, getDefaultParamsForType } from '@marketmind/trading-core';

export type IndicatorParams = Record<string, IndicatorParamValue>;

export interface IndicatorForm {
  catalogType: string;
  label: string;
  params: IndicatorParams;
  isLabelTyped: boolean;
}

const FIRST_CATALOG_TYPE = Object.values(INDICATOR_CATALOG)[0]?.type ?? 'ema';

const defaultLabelOf = (catalogType: string, params: IndicatorParams): string => {
  try {
    return INDICATOR_CATALOG[catalogType]?.defaultLabel(params) ?? catalogType.toUpperCase();
  } catch {
    return catalogType.toUpperCase();
  }
};

const withDefaultLabel = (form: IndicatorForm): IndicatorForm =>
  form.isLabelTyped ? form : { ...form, label: defaultLabelOf(form.catalogType, form.params) };

export const indicatorFormOf = (indicator?: UserIndicator): IndicatorForm => {
  if (!indicator) {
    return withDefaultLabel({
      catalogType: FIRST_CATALOG_TYPE,
      label: '',
      params: getDefaultParamsForType(FIRST_CATALOG_TYPE),
      isLabelTyped: false,
    });
  }
  const { catalogType, label, params } = indicator;
  return { catalogType, label, params, isLabelTyped: true };
};

export const withCatalogType = (form: IndicatorForm, catalogType: string): IndicatorForm =>
  withDefaultLabel({ ...form, catalogType, params: getDefaultParamsForType(catalogType) });

export const withParam = (form: IndicatorForm, key: string, value: IndicatorParamValue): IndicatorForm =>
  withDefaultLabel({ ...form, params: { ...form.params, [key]: value } });
