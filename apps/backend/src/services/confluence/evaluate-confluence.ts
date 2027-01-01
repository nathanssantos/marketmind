import { getDefaultConfluenceWeight, getKlineClose, type Kline, type MarketType, type PositionSide } from '@marketmind/types';
import {
  INDICATOR_CATALOG,
  calculateConfluenceScore,
  evaluateCondition,
  getNativeSeriesEvaluator,
  type ConfluenceCondition,
  type ConfluenceScoreBreakdown,
  type IndicatorDefinition,
} from '@marketmind/trading-core';
import { and, desc, eq, lte } from 'drizzle-orm';
import { db } from '../../db';
import { klines as klinesTable, userIndicators } from '../../db/schema';
import { klinesClosedBy } from '../filters/external-klines';
import { mapDbKlinesToApi } from '../../utils/kline-mapper';
import { parseIndicatorParams } from '../../utils/profile-transformers';
import { prefetchKlines } from '../klines/kline-prefetch';
import { PineIndicatorService, type MultiIndicatorType, type SingleIndicatorType } from '../pine/PineIndicatorService';

type Series = (number | null)[];

const pineService = new PineIndicatorService();

const CONFLUENCE_KLINE_LOOKBACK = 500;

export interface EvaluateConfluenceInput {
  userId: string;
  symbol: string;
  interval: string;
  marketType: MarketType;
  conditions: ConfluenceCondition[];
  side?: PositionSide | 'BOTH';
  referenceTime?: number;
  getKlines?: (interval: string) => Promise<Kline[]>;
}

export interface EvaluateConfluenceConditionResult {
  conditionId: string;
  userIndicatorId: string;
  indicatorLabel: string;
  catalogType: string;
  timeframe: string;
  resolvedTimeframe: string;
  op: ConfluenceCondition['op'];
  tier: ConfluenceCondition['tier'];
  side: ConfluenceCondition['side'];
  weight: number;
  enabled: boolean;
  evaluated: boolean;
  passed: boolean;
  value: number | null;
  countedLong: boolean;
  countedShort: boolean;
  error?: string;
}

export interface EvaluateConfluenceResult {
  results: EvaluateConfluenceConditionResult[];
  score: ConfluenceScoreBreakdown;
  scoreLong: ConfluenceScoreBreakdown;
  scoreShort: ConfluenceScoreBreakdown;
}

interface UserIndicatorRow {
  id: string;
  catalogType: string;
  label: string;
  params: Record<string, number | string | boolean>;
}

const toNumericParams = (
  params: Record<string, number | string | boolean>,
): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(params)) {
    if (typeof val === 'number') out[key] = val;
    else if (typeof val === 'string') {
      const n = parseFloat(val);
      if (Number.isFinite(n)) out[key] = n;
    }
  }
  return out;
};

const resolveTimeframe = (conditionTf: string, currentInterval: string): string =>
  conditionTf === 'current' ? currentInterval : conditionTf;

const fetchKlinesForTimeframe = async (
  symbol: string,
  interval: string,
  marketType: MarketType,
  referenceTime?: number,
): Promise<Kline[]> => {
  if (referenceTime == null) {
    await prefetchKlines({ symbol, interval, targetCount: CONFLUENCE_KLINE_LOOKBACK, marketType });
  }

  const baseWhere = [
    eq(klinesTable.symbol, symbol),
    eq(klinesTable.interval, interval),
    eq(klinesTable.marketType, marketType),
  ];
  if (referenceTime != null) baseWhere.push(lte(klinesTable.closeTime, new Date(referenceTime)));

  const rows = await db.query.klines.findMany({
    where: and(...baseWhere),
    orderBy: [desc(klinesTable.openTime)],
    limit: CONFLUENCE_KLINE_LOOKBACK,
  });

  rows.sort((a, b) => a.openTime.getTime() - b.openTime.getTime());

  return mapDbKlinesToApi(rows);
};

const PINE_SINGLE_TYPES = [
  'sma', 'ema', 'rsi', 'atr', 'hma', 'wma', 'cci', 'mfi',
  'roc', 'cmo', 'vwap', 'obv', 'wpr', 'tsi', 'sar',
] as const satisfies SingleIndicatorType[];
const PINE_MULTI_TYPES = ['bb', 'macd', 'stoch', 'kc', 'supertrend', 'dmi'] as const satisfies MultiIndicatorType[];

const outputOf = ({ type, outputs, evaluator }: IndicatorDefinition, seriesByOutput: Record<string, Series>, source: string): Series => {
  const key = evaluator.outputKey ?? outputs[0]?.key;
  if (!key) throw new Error(`No outputKey available for ${type}`);
  const series = seriesByOutput[key];
  if (!series) throw new Error(`Output "${key}" not found for ${source}${type}`);
  return series;
};

const computeIndicatorSeries = async (definition: IndicatorDefinition, klines: Kline[], params: Record<string, number>): Promise<Series> => {
  const { service, scriptId } = definition.evaluator;
  if (service === 'pine') {
    const singleType = PINE_SINGLE_TYPES.find((type) => type === scriptId);
    if (singleType) return pineService.compute(singleType, klines, params);
    const multiType = PINE_MULTI_TYPES.find((type) => type === scriptId);
    if (!multiType) throw new Error(`Pine scriptId not supported: ${scriptId}`);
    return outputOf(definition, await pineService.computeMulti(multiType, klines, params), '');
  }

  const evaluator = getNativeSeriesEvaluator(scriptId);
  if (!evaluator) throw new Error(`Native scriptId not supported: ${scriptId}`);
  return outputOf(definition, evaluator(klines, params), 'native ');
};

const closeSeriesOf = (klines: Kline[]): Series =>
  klines.map((kline) => {
    const close = getKlineClose(kline);
    return Number.isFinite(close) ? close : null;
  });

const dedupKey = (condition: ConfluenceCondition, interval: string): string =>
  `${condition.userIndicatorId}::${resolveTimeframe(condition.timeframe, interval)}::${condition.op}::${JSON.stringify(condition.threshold ?? null)}`;

const countedConditionIds = (conditions: ConfluenceCondition[], side: PositionSide, interval: string): Set<string> => {
  const countedByKey = new Map<string, ConfluenceCondition>();
  for (const condition of conditions) {
    if (condition.side !== side && condition.side !== 'BOTH') continue;
    const key = dedupKey(condition, interval);
    const counted = countedByKey.get(key);
    const isMoreExplicit = counted?.timeframe === 'current' && condition.timeframe !== 'current';
    if (!counted || isMoreExplicit) countedByKey.set(key, condition);
  }
  return new Set(Array.from(countedByKey.values(), ({ id }) => id));
};

const scoreOf = (countedResults: EvaluateConfluenceConditionResult[]): ConfluenceScoreBreakdown => {
  const weightOf = (results: EvaluateConfluenceConditionResult[]): number => results.reduce((sum, { weight }) => sum + weight, 0);
  const evaluated = countedResults.filter((result) => result.evaluated);
  const required = evaluated.filter(({ tier }) => tier === 'required');
  const preferred = evaluated.filter(({ tier }) => tier !== 'required');
  const requiredPassed = required.filter(({ passed }) => passed);
  const preferredPassed = preferred.filter(({ passed }) => passed);
  return calculateConfluenceScore({
    requiredTotal: required.length,
    requiredPassed: requiredPassed.length,
    requiredWeightTotal: weightOf(required),
    requiredWeightPassed: weightOf(requiredPassed),
    preferredTotal: preferred.length,
    preferredPassed: preferredPassed.length,
    preferredWeightTotal: weightOf(preferred),
    preferredWeightPassed: weightOf(preferredPassed),
  });
};

const loadIndicators = async (userId: string, conditions: ConfluenceCondition[]): Promise<Map<string, UserIndicatorRow>> => {
  const usedIds = new Set(conditions.map(({ userIndicatorId }) => userIndicatorId));
  const rows = await db.select().from(userIndicators).where(eq(userIndicators.userId, userId));
  return new Map(rows
    .filter(({ id }) => usedIds.has(id))
    .map(({ id, catalogType, label, params }) => [id, { id, catalogType, label, params: parseIndicatorParams(params) }]));
};

const loadKlinesByTimeframe = async (
  { symbol, interval, marketType, referenceTime, getKlines }: EvaluateConfluenceInput,
  conditions: ConfluenceCondition[],
): Promise<Map<string, Kline[]>> => {
  const timeframes = new Set(conditions.map(({ timeframe }) => resolveTimeframe(timeframe, interval)));
  return new Map(await Promise.all(Array.from(timeframes, async (timeframe): Promise<[string, Kline[]]> => [
    timeframe,
    getKlines
      ? klinesClosedBy(await getKlines(timeframe), { closeTime: referenceTime ?? Date.now(), limit: CONFLUENCE_KLINE_LOOKBACK })
      : await fetchKlinesForTimeframe(symbol, timeframe, marketType, referenceTime),
  ])));
};

const weightOfCondition = ({ weight, timeframe }: ConfluenceCondition): number =>
  Number.isFinite(weight) && weight > 0 ? weight : getDefaultConfluenceWeight(timeframe);

type ConditionOutcome = Pick<EvaluateConfluenceConditionResult, 'evaluated' | 'passed' | 'value' | 'error'>;

const notEvaluated = (error: string): ConditionOutcome => ({ evaluated: false, passed: false, value: null, error });

const messageOf = (error: unknown, fallback: string): string => (error instanceof Error ? error.message : fallback);

class ConditionEvaluator {
  private readonly seriesByIndicator = new Map<string, Series>();

  constructor(private readonly klinesByTimeframe: Map<string, Kline[]>) {}

  async evaluate({ op, threshold }: ConfluenceCondition, indicator: UserIndicatorRow | undefined, timeframe: string): Promise<ConditionOutcome> {
    if (!indicator) return notEvaluated('User indicator not found');
    const definition = INDICATOR_CATALOG[indicator.catalogType];
    if (!definition) return notEvaluated(`Unknown catalog type: ${indicator.catalogType}`);

    const klines = this.klinesByTimeframe.get(timeframe) ?? [];
    let series: Series;
    try {
      series = await this.seriesOf(definition, indicator, timeframe, klines);
    } catch (error) {
      return notEvaluated(messageOf(error, 'compute failed'));
    }

    try {
      const { passed, value } = evaluateCondition({ series, op, threshold, valueRange: definition.valueRange, closeSeries: closeSeriesOf(klines) });
      return { evaluated: true, passed, value };
    } catch (error) {
      return notEvaluated(messageOf(error, 'evaluate failed'));
    }
  }

  private async seriesOf(definition: IndicatorDefinition, { id, params }: UserIndicatorRow, timeframe: string, klines: Kline[]): Promise<Series> {
    const key = `${id}::${timeframe}`;
    const known = this.seriesByIndicator.get(key);
    if (known) return known;
    const series = await computeIndicatorSeries(definition, klines, toNumericParams(params));
    this.seriesByIndicator.set(key, series);
    return series;
  }
}

export const evaluateConfluence = async (input: EvaluateConfluenceInput): Promise<EvaluateConfluenceResult> => {
  const { userId, interval, side } = input;
  const conditions = input.conditions.filter(({ enabled }) => enabled);
  if (conditions.length === 0) {
    const emptyScore = scoreOf([]);
    return { results: [], score: emptyScore, scoreLong: emptyScore, scoreShort: emptyScore };
  }

  const indicators = await loadIndicators(userId, conditions);
  const evaluator = new ConditionEvaluator(await loadKlinesByTimeframe(input, conditions));
  const countedLongIds = countedConditionIds(conditions, 'LONG', interval);
  const countedShortIds = countedConditionIds(conditions, 'SHORT', interval);

  const results: EvaluateConfluenceConditionResult[] = [];
  for (const condition of conditions) {
    const resolvedTimeframe = resolveTimeframe(condition.timeframe, interval);
    const indicator = indicators.get(condition.userIndicatorId);
    results.push({
      conditionId: condition.id,
      userIndicatorId: condition.userIndicatorId,
      indicatorLabel: indicator?.label ?? '',
      catalogType: indicator?.catalogType ?? '',
      timeframe: condition.timeframe,
      resolvedTimeframe,
      op: condition.op,
      tier: condition.tier,
      side: condition.side,
      weight: weightOfCondition(condition),
      enabled: condition.enabled,
      countedLong: countedLongIds.has(condition.id),
      countedShort: countedShortIds.has(condition.id),
      ...await evaluator.evaluate(condition, indicator, resolvedTimeframe),
    });
  }

  const scoreLong = scoreOf(results.filter(({ countedLong }) => countedLong));
  const scoreShort = scoreOf(results.filter(({ countedShort }) => countedShort));
  return { results, score: side === 'SHORT' ? scoreShort : scoreLong, scoreLong, scoreShort };
};
