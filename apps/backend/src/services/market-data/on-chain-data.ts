import { COINMETRICS_BASE_URL, MINING_COST_MODEL, ON_CHAIN_CACHE_TTL, ON_CHAIN_HISTORY_DAYS } from '../../constants/on-chain';
import { logger } from '../../logging/logger';
import { SimpleCache } from '../../utils/cache';

interface MVRVDataPoint {
  timestamp: number;
  value: number;
}

interface ProductionCostDataPoint {
  timestamp: number;
  productionCost: number;
  btcPrice: number;
}

interface OnChainResult {
  mvrv: { current: number | null; history: MVRVDataPoint[] };
  productionCost: { currentCost: number | null; currentPrice: number | null; history: ProductionCostDataPoint[] };
}

interface CoinMetricsDataPoint {
  time: string;
  CapMVRVCur?: string | null;
  HashRate?: string | null;
  BlkCnt?: string | null;
  PriceUSD?: string | null;
}

const HOURS_PER_DAY = 24;
const EMPTY_RESULT: OnChainResult = {
  mvrv: { current: null, history: [] },
  productionCost: { currentCost: null, currentPrice: null, history: [] },
};

const readMetric = (value: string | null | undefined): number | null => {
  const metric = value ? parseFloat(value) : NaN;
  return isNaN(metric) ? null : metric;
};

const calculateProductionCost = (hashRateTHs: number, blockCount: number): number => {
  const totalPowerWatts = hashRateTHs * MINING_COST_MODEL.ASIC_EFFICIENCY_J_PER_TH;
  const dailyEnergyKWh = (totalPowerWatts * HOURS_PER_DAY) / 1000;
  const dailyCostUSD = dailyEnergyKWh * MINING_COST_MODEL.ELECTRICITY_COST_PER_KWH;
  return dailyCostUSD / (blockCount * MINING_COST_MODEL.BLOCK_REWARD);
};

const mvrvOf = (point: CoinMetricsDataPoint): MVRVDataPoint[] => {
  const value = readMetric(point.CapMVRVCur);
  return value === null ? [] : [{ timestamp: new Date(point.time).getTime(), value }];
};

const productionCostOf = (point: CoinMetricsDataPoint): ProductionCostDataPoint[] => {
  const hashRate = readMetric(point.HashRate);
  const blockCount = readMetric(point.BlkCnt);
  const btcPrice = readMetric(point.PriceUSD);
  if (hashRate === null || blockCount === null || btcPrice === null || blockCount <= 0) return [];
  return [{
    timestamp: new Date(point.time).getTime(),
    productionCost: calculateProductionCost(hashRate, blockCount),
    btcPrice,
  }];
};

const summarize = (points: CoinMetricsDataPoint[]): OnChainResult => {
  const mvrvHistory = points.flatMap(mvrvOf);
  const costHistory = points.flatMap(productionCostOf);
  const lastCost = costHistory.at(-1);
  return {
    mvrv: { current: mvrvHistory.at(-1)?.value ?? null, history: mvrvHistory },
    productionCost: {
      currentCost: lastCost?.productionCost ?? null,
      currentPrice: lastCost?.btcPrice ?? null,
      history: costHistory,
    },
  };
};

const metricsUrl = (): string => {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - ON_CHAIN_HISTORY_DAYS);
  const startDay = startDate.toISOString().slice(0, 'YYYY-MM-DD'.length);
  return `${COINMETRICS_BASE_URL}/timeseries/asset-metrics?assets=btc&metrics=CapMVRVCur,HashRate,BlkCnt,PriceUSD&frequency=1d&start_time=${startDay}&page_size=370`;
};

class OnChainDataService {
  private readonly cache = new SimpleCache<OnChainResult>(ON_CHAIN_CACHE_TTL);

  async getOnChainMetrics(): Promise<OnChainResult> {
    const cached = this.cache.get();
    if (cached) return cached;

    try {
      const response = await fetch(metricsUrl(), { headers: { Accept: 'application/json' } });

      if (!response.ok) {
        logger.warn({ status: response.status }, 'Failed to fetch CoinMetrics on-chain data');
        return EMPTY_RESULT;
      }

      const { data } = await response.json() as { data?: CoinMetricsDataPoint[] };
      if (!data || data.length === 0) {
        logger.warn('Invalid CoinMetrics response format');
        return EMPTY_RESULT;
      }

      const result = summarize(data);
      this.cache.set(result);
      return result;
    } catch (error) {
      logger.error({ error }, 'Error fetching CoinMetrics on-chain data');
      return EMPTY_RESULT;
    }
  }
}

let onChainDataService: OnChainDataService | null = null;

export const getOnChainDataService = (): OnChainDataService => {
  onChainDataService ??= new OnChainDataService();
  return onChainDataService;
};
