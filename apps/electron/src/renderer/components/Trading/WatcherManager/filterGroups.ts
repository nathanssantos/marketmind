export interface FilterSwitch {
  field:
    | 'useMtfFilter'
    | 'useBtcCorrelationFilter'
    | 'useMarketRegimeFilter'
    | 'useTrendFilter'
    | 'useDirectionFilter'
    | 'useMomentumTimingFilter'
    | 'useStochasticFilter'
    | 'useStochasticRecoveryFilter'
    | 'useStochasticHtfFilter'
    | 'useStochasticRecoveryHtfFilter'
    | 'useAdxFilter'
    | 'useVolumeFilter'
    | 'useFundingFilter'
    | 'useConfluenceScoring'
    | 'useChoppinessFilter'
    | 'useSessionFilter'
    | 'useBollingerSqueezeFilter'
    | 'useVwapFilter'
    | 'useSuperTrendFilter';
  textKey: string;
  isFuturesOnly?: boolean;
}

interface FilterGroup {
  titleKey?: string;
  filters: FilterSwitch[];
}

export const FILTER_GROUPS: FilterGroup[] = [
  {
    filters: [
      { field: 'useMtfFilter', textKey: 'mtf' },
      { field: 'useBtcCorrelationFilter', textKey: 'btcCorrelation' },
      { field: 'useMarketRegimeFilter', textKey: 'marketRegime' },
      { field: 'useTrendFilter', textKey: 'trend' },
      { field: 'useDirectionFilter', textKey: 'direction' },
    ],
  },
  {
    titleKey: 'timingFilters',
    filters: [
      { field: 'useMomentumTimingFilter', textKey: 'momentumTiming' },
      { field: 'useStochasticFilter', textKey: 'stochastic' },
      { field: 'useStochasticRecoveryFilter', textKey: 'stochasticRecovery' },
      { field: 'useStochasticHtfFilter', textKey: 'stochasticHtf' },
      { field: 'useStochasticRecoveryHtfFilter', textKey: 'stochasticRecoveryHtf' },
      { field: 'useAdxFilter', textKey: 'adx' },
      { field: 'useVolumeFilter', textKey: 'volume' },
    ],
  },
  {
    titleKey: 'marketFilters',
    filters: [
      { field: 'useFundingFilter', textKey: 'funding', isFuturesOnly: true },
      { field: 'useConfluenceScoring', textKey: 'confluence' },
    ],
  },
  {
    titleKey: 'volatilityFilters',
    filters: [
      { field: 'useChoppinessFilter', textKey: 'choppiness' },
      { field: 'useSessionFilter', textKey: 'session' },
      { field: 'useBollingerSqueezeFilter', textKey: 'bollingerSqueeze' },
      { field: 'useVwapFilter', textKey: 'vwap' },
      { field: 'useSuperTrendFilter', textKey: 'supertrend' },
    ],
  },
];
