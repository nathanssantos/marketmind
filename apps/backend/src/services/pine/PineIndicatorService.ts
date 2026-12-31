import { PineTS } from 'pinets';
import type { Kline } from '@marketmind/types';
import { DEFAULT_PINE_PARAMS } from './constants';
import { mapKlineToPineTS } from './pine-klines';

type IndicatorParams = Record<string, number>;
type IndicatorSeries = (number | null)[];

interface MultiOutputScript {
  declaration: string;
  variableByOutput: Record<string, string>;
}

type IndicatorPlots = Record<string, { data?: { value?: number | null }[] } | undefined>;

export type SingleIndicatorType =
  | 'sma' | 'ema' | 'rsi' | 'atr' | 'hma' | 'wma' | 'cci' | 'mfi'
  | 'roc' | 'cmo' | 'vwap' | 'obv' | 'wpr' | 'tsi' | 'sar' | 'highest' | 'lowest';

export type MultiIndicatorType =
  | 'bb' | 'macd' | 'stoch' | 'kc' | 'supertrend' | 'dmi';

type ScriptsOf<Type extends SingleIndicatorType | MultiIndicatorType, Script> = {
  [Name in Type]: (params: { [Param in keyof (typeof DEFAULT_PINE_PARAMS)[Name]]: number }) => Script;
};

const SINGLE_SCRIPTS: ScriptsOf<SingleIndicatorType, string> = {
  sma: ({ period }) => `ta.sma(close, ${period})`,
  ema: ({ period }) => `ta.ema(close, ${period})`,
  rsi: ({ period }) => `ta.rsi(close, ${period})`,
  atr: ({ period }) => `ta.atr(${period})`,
  hma: ({ period }) => `ta.hma(close, ${period})`,
  wma: ({ period }) => `ta.wma(close, ${period})`,
  cci: ({ period }) => `nz((hlc3 - ta.sma(hlc3, ${period})) / (0.015 * ta.dev(hlc3, ${period})))`,
  mfi: ({ period }) => `ta.mfi(hlc3, ${period})`,
  roc: ({ period }) => `ta.roc(close, ${period})`,
  cmo: ({ period }) => `ta.cmo(close, ${period})`,
  vwap: () => 'ta.vwap(hlc3)',
  obv: () => 'ta.obv()',
  wpr: ({ period }) => `ta.wpr(${period})`,
  tsi: ({ shortPeriod, longPeriod }) => `ta.tsi(close, ${shortPeriod}, ${longPeriod})`,
  sar: ({ start, increment, max }) => `ta.sar(${start}, ${increment}, ${max})`,
  highest: ({ period }) => `ta.highest(high, ${period})`,
  lowest: ({ period }) => `ta.lowest(low, ${period})`,
};

const MULTI_SCRIPTS: ScriptsOf<MultiIndicatorType, MultiOutputScript> = {
  bb: ({ period, stdDev }) => ({
    declaration: `[_bb_m, _bb_u, _bb_l] = ta.bb(close, ${period}, ${stdDev})`,
    variableByOutput: { middle: '_bb_m', upper: '_bb_u', lower: '_bb_l' },
  }),
  macd: ({ fastPeriod, slowPeriod, signalPeriod }) => ({
    declaration: `[_mc_l, _mc_s, _mc_h] = ta.macd(close, ${fastPeriod}, ${slowPeriod}, ${signalPeriod})`,
    variableByOutput: { line: '_mc_l', signal: '_mc_s', histogram: '_mc_h' },
  }),
  stoch: ({ period, smoothK, smoothD }) => ({
    declaration: `_raw_k = ta.stoch(close, high, low, ${period})\n_st_k = ta.sma(_raw_k, ${smoothK})\n_st_d = ta.sma(_st_k, ${smoothD})`,
    variableByOutput: { k: '_st_k', d: '_st_d' },
  }),
  kc: ({ period, multiplier }) => ({
    declaration: `[_kc_m, _kc_u, _kc_l] = ta.kc(close, ${period}, ${multiplier})`,
    variableByOutput: { middle: '_kc_m', upper: '_kc_u', lower: '_kc_l' },
  }),
  supertrend: ({ period, multiplier }) => ({
    declaration: `[_sup_v, _sup_d] = ta.supertrend(${multiplier}, ${period})`,
    variableByOutput: { value: '_sup_v', direction: '_sup_d' },
  }),
  dmi: ({ period }) => ({
    declaration: `[_dm_p, _dm_m, _dm_a] = ta.dmi(${period}, ${period})`,
    variableByOutput: { plusDI: '_dm_p', minusDI: '_dm_m', adx: '_dm_a' },
  }),
};

const scriptOf = <Script>(
  scripts: object,
  type: SingleIndicatorType | MultiIndicatorType,
  params: IndicatorParams
): Script | null => {
  const build = (scripts as Partial<Record<string, (params: IndicatorParams) => Script>>)[type];
  return build ? build({ ...DEFAULT_PINE_PARAMS[type], ...params }) : null;
};

const runScript = async (klines: Kline[], body: string): Promise<IndicatorPlots> => {
  const pine = new PineTS(klines.map(mapKlineToPineTS), 'IND', '1h');
  await pine.ready();
  const context = await pine.run(`//@version=5\nindicator("ind")\n${body}`);
  return context.plots as IndicatorPlots;
};

const seriesOf = (plots: IndicatorPlots, output: string): IndicatorSeries =>
  plots[output]?.data?.map(({ value }) => (typeof value === 'number' && !Number.isNaN(value) ? value : null)) ?? [];

export class PineIndicatorService {
  async compute(type: SingleIndicatorType, klines: Kline[], params: IndicatorParams = {}): Promise<IndicatorSeries> {
    if (klines.length === 0) return [];

    const expression = scriptOf<string>(SINGLE_SCRIPTS, type, params);
    if (expression === null) throw new Error(`Unsupported single indicator type: ${type}`);

    return seriesOf(await runScript(klines, `plot(${expression}, "r")`), 'r');
  }

  async computeMulti(
    type: MultiIndicatorType,
    klines: Kline[],
    params: IndicatorParams = {}
  ): Promise<Record<string, IndicatorSeries>> {
    if (klines.length === 0) return {};

    const script = scriptOf<MultiOutputScript>(MULTI_SCRIPTS, type, params);
    if (script === null) throw new Error(`Unsupported multi indicator type: ${type}`);

    const plotLines = Object.entries(script.variableByOutput).map(([output, variable]) => `plot(${variable}, "${output}")`);
    const plots = await runScript(klines, [script.declaration, ...plotLines].join('\n'));
    return Object.fromEntries(Object.keys(script.variableByOutput).map((output) => [output, seriesOf(plots, output)]));
  }
}
