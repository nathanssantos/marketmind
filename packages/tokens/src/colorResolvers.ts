import { semanticTokenColors } from './semanticTokens';

export type ColorMode = 'light' | 'dark';

interface TokenTree {
  readonly [name: string]: string | readonly string[] | TokenTree;
}

type Resolved<Tree> = {
  -readonly [Name in keyof Tree]: Tree[Name] extends string
    ? string
    : Tree[Name] extends readonly string[]
      ? string[]
      : Resolved<Tree[Name]>;
};

const CHART_COLOR_TOKENS = {
  background: 'chart.background',
  bullish: 'chart.bullish',
  bearish: 'chart.bearish',
  volume: 'chart.volume',
  grid: 'chart.grid',
  text: 'chart.axis.label',
  axisLabel: 'chart.axis.label',
  axisLine: 'chart.axis.line',
  crosshair: 'chart.crosshair',
  currentPriceLine: 'chart.currentPrice.line',
  currentPriceLabel: {
    bg: 'chart.currentPrice.label.bg',
    text: 'chart.currentPrice.label.text',
  },
  lineDefault: 'chart.line.default',
  line: 'chart.line.default',
  ma: [
    'chart.ma.1',
    'chart.ma.2',
    'chart.ma.3',
    'chart.ma.4',
    'chart.ma.5',
    'chart.ma.6',
    'chart.ma.7',
    'chart.ma.8',
  ],
  stochastic: {
    k: 'chart.stochastic.k',
    d: 'chart.stochastic.d',
    zone: 'chart.stochastic.zone',
  },
  rsi: {
    line: 'chart.rsi.line',
    zone: 'chart.rsi.zone',
  },
  bollingerBands: {
    upper: 'chart.bollingerBands.upper',
    middle: 'chart.bollingerBands.middle',
    lower: 'chart.bollingerBands.lower',
    fill: 'chart.bollingerBands.fill',
  },
  atr: {
    line: 'chart.atr.line',
  },
  macd: {
    macdLine: 'chart.macd.macdLine',
    signalLine: 'chart.macd.signalLine',
    histogramPositive: 'chart.macd.histogramPositive',
    histogramNegative: 'chart.macd.histogramNegative',
    zeroLine: 'chart.macd.zeroLine',
  },
  adx: {
    adxLine: 'chart.adx.adxLine',
    plusDI: 'chart.adx.plusDI',
    minusDI: 'chart.adx.minusDI',
    threshold: 'chart.adx.threshold',
  },
  williamsR: {
    line: 'chart.williamsR.line',
    zone: 'chart.williamsR.zone',
  },
  cci: {
    line: 'chart.cci.line',
    zone: 'chart.cci.zone',
  },
  ichimoku: {
    tenkan: 'chart.ichimoku.tenkan',
    kijun: 'chart.ichimoku.kijun',
    senkouAFill: 'chart.ichimoku.senkouAFill',
    senkouBFill: 'chart.ichimoku.senkouBFill',
    chikou: 'chart.ichimoku.chikou',
  },
  supertrend: {
    up: 'chart.supertrend.up',
    down: 'chart.supertrend.down',
  },
  parabolicSar: {
    bullish: 'chart.parabolicSar.bullish',
    bearish: 'chart.parabolicSar.bearish',
  },
  keltner: {
    upper: 'chart.keltner.upper',
    middle: 'chart.keltner.middle',
    lower: 'chart.keltner.lower',
    fill: 'chart.keltner.fill',
  },
  donchian: {
    upper: 'chart.donchian.upper',
    middle: 'chart.donchian.middle',
    lower: 'chart.donchian.lower',
    fill: 'chart.donchian.fill',
  },
  obv: {
    line: 'chart.obv.line',
    sma: 'chart.obv.sma',
  },
  cmf: {
    positive: 'chart.cmf.positive',
    negative: 'chart.cmf.negative',
  },
  stochRsi: {
    k: 'chart.stochRsi.k',
    d: 'chart.stochRsi.d',
  },
  klinger: {
    kvoLine: 'chart.klinger.kvoLine',
    signalLine: 'chart.klinger.signalLine',
    zeroLine: 'chart.klinger.zeroLine',
  },
  elderRay: {
    bullPower: 'chart.elderRay.bullPower',
    bearPower: 'chart.elderRay.bearPower',
  },
  aroon: {
    upLine: 'chart.aroon.upLine',
    downLine: 'chart.aroon.downLine',
    zone: 'chart.aroon.zone',
  },
  vortex: {
    viPlusLine: 'chart.vortex.viPlusLine',
    viMinusLine: 'chart.vortex.viMinusLine',
  },
  mfi: {
    line: 'chart.mfi.line',
    zone: 'chart.mfi.zone',
  },
  roc: {
    line: 'chart.roc.line',
  },
  ao: {
    positive: 'chart.ao.positive',
    negative: 'chart.ao.negative',
  },
  tsi: {
    tsiLine: 'chart.tsi.tsiLine',
    signalLine: 'chart.tsi.signalLine',
  },
  ppo: {
    ppoLine: 'chart.ppo.ppoLine',
    signalLine: 'chart.ppo.signalLine',
    histogramPositive: 'chart.ppo.histogramPositive',
    histogramNegative: 'chart.ppo.histogramNegative',
    zeroLine: 'chart.ppo.zeroLine',
  },
  cmo: {
    line: 'chart.cmo.line',
    zone: 'chart.cmo.zone',
  },
  ultimateOsc: {
    line: 'chart.ultimateOsc.line',
    zone: 'chart.ultimateOsc.zone',
  },
  dema: {
    line: 'chart.dema.line',
  },
  tema: {
    line: 'chart.tema.line',
  },
  wma: {
    line: 'chart.wma.line',
  },
  hma: {
    line: 'chart.hma.line',
  },
  pivotPoints: {
    pivot: 'chart.pivotPoints.pivot',
    support: 'chart.pivotPoints.support',
    resistance: 'chart.pivotPoints.resistance',
  },
  fibonacci: {
    level0: 'chart.fibonacci.level0',
    level236: 'chart.fibonacci.level236',
    level382: 'chart.fibonacci.level382',
    level50: 'chart.fibonacci.level50',
    level618: 'chart.fibonacci.level618',
    level786: 'chart.fibonacci.level786',
    level886: 'chart.fibonacci.level886',
    level100: 'chart.fibonacci.level100',
    level127: 'chart.fibonacci.level127',
    level138: 'chart.fibonacci.level138',
    level161: 'chart.fibonacci.level161',
    level200: 'chart.fibonacci.level200',
    level261: 'chart.fibonacci.level261',
    level300: 'chart.fibonacci.level300',
    level361: 'chart.fibonacci.level361',
    level423: 'chart.fibonacci.level423',
  },
  fvg: {
    bullish: 'chart.fvg.bullish',
    bearish: 'chart.fvg.bearish',
    bullishBorder: 'chart.fvg.bullishBorder',
    bearishBorder: 'chart.fvg.bearishBorder',
  },
  liquidityLevels: {
    support: 'chart.liquidityLevels.support',
    resistance: 'chart.liquidityLevels.resistance',
    supportBg: 'chart.liquidityLevels.supportBg',
    resistanceBg: 'chart.liquidityLevels.resistanceBg',
  },
  orderFlow: {
    cvdLine: 'chart.orderFlow.cvdLine',
    imbalanceLine: 'chart.orderFlow.imbalanceLine',
    pocLine: 'chart.orderFlow.pocLine',
    valueAreaFill: 'chart.orderFlow.valueAreaFill',
  },
  vwap: {
    daily: 'chart.vwap.daily',
    weekly: 'chart.vwap.weekly',
    monthly: 'chart.vwap.monthly',
  },
  atrTrailing: {
    long: 'chart.atr.long',
    short: 'chart.atr.short',
  },
  drawing: {
    fibonacci: 'chart.drawing.fibonacci',
    fibGolden: 'chart.drawing.fibGolden',
    fibKeyLevel: 'chart.drawing.fibKeyLevel',
    buyZone: 'chart.drawing.buyZone',
    dangerZone: 'chart.drawing.dangerZone',
    selected: 'chart.drawing.selected',
    labelBg: 'chart.drawing.labelBg',
    areaFill: 'chart.drawing.areaFill',
    snapIndicator: 'chart.drawing.snapIndicator',
    snapLabel: 'chart.drawing.snapLabel',
  },
  indicatorZone: 'chart.indicator.zone',
  panel: {
    background: 'chart.panel.background',
    scaleLabel: 'chart.panel.scaleLabel',
    label: 'chart.panel.label',
  },
} as const satisfies TokenTree;

const WATERMARK: Record<ColorMode, string> = { light: 'rgba(0, 0, 0, 0.03)', dark: 'rgba(255, 255, 255, 0.03)' };
const HIGHLIGHTED: Record<ColorMode, string> = { light: '#ffc107', dark: '#ffeb3b' };

export interface ChartPalette {
  bullish: string;
  bearish: string;
  background: string;
  grid: string;
}

export type ChartColors = Resolved<typeof CHART_COLOR_TOKENS> & { watermark: string; highlighted: string };

const resolveTokenValue = (token: unknown, colorMode: ColorMode): string => {
  if (!token || typeof token !== 'object' || !('value' in token)) return '';
  const tokenValue = (token as { value: string | { base: string; _dark?: string } }).value;
  if (typeof tokenValue === 'string') return tokenValue;
  return colorMode === 'dark' ? (tokenValue._dark ?? tokenValue.base) : tokenValue.base;
};

const resolve = (key: string, colorMode: ColorMode): string =>
  resolveTokenValue((semanticTokenColors as Record<string, unknown>)[key], colorMode);

const resolveTree = <Tree extends TokenTree>(tree: Tree, colorMode: ColorMode): Resolved<Tree> =>
  Object.fromEntries(
    Object.entries(tree).map(([name, entry]) => {
      if (typeof entry === 'string') return [name, resolve(entry, colorMode)];
      if (Array.isArray(entry)) return [name, entry.map((key: string) => resolve(key, colorMode))];
      return [name, resolveTree(entry as TokenTree, colorMode)];
    }),
  ) as Resolved<Tree>;

export const getChartColors = (colorMode: ColorMode, palette?: ChartPalette): ChartColors => ({
  ...resolveTree(CHART_COLOR_TOKENS, colorMode),
  watermark: WATERMARK[colorMode],
  highlighted: HIGHLIGHTED[colorMode],
  ...(palette && { bullish: palette.bullish, bearish: palette.bearish, background: palette.background, grid: palette.grid }),
});

export const getPnLColor = (value: number, colorMode: ColorMode = 'dark'): string => {
  if (value > 0) return resolve('trading.profit', colorMode);
  return resolve(value < 0 ? 'trading.loss' : 'trading.neutral', colorMode);
};
