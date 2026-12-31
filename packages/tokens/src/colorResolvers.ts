import { semanticTokenColors } from './semanticTokens';

export type ColorMode = 'light' | 'dark';

interface TokenTree {
  readonly [name: string]: string | TokenTree;
}

type Resolved<Tree> = {
  -readonly [Name in keyof Tree]: Tree[Name] extends string
    ? string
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
  lineDefault: 'chart.line.default',
  ichimoku: {
    tenkan: 'chart.ichimoku.tenkan',
    kijun: 'chart.ichimoku.kijun',
    senkouAFill: 'chart.ichimoku.senkouAFill',
    senkouBFill: 'chart.ichimoku.senkouBFill',
    chikou: 'chart.ichimoku.chikou',
  },
  pivotPoints: {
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
    pocLine: 'chart.orderFlow.pocLine',
  },
  drawing: {
    fibGolden: 'chart.drawing.fibGolden',
    fibKeyLevel: 'chart.drawing.fibKeyLevel',
    labelBg: 'chart.drawing.labelBg',
    areaFill: 'chart.drawing.areaFill',
    snapIndicator: 'chart.drawing.snapIndicator',
    snapLabel: 'chart.drawing.snapLabel',
  },
} as const satisfies TokenTree;

export interface ChartPalette {
  bullish: string;
  bearish: string;
  background: string;
  grid: string;
}

export type ChartColors = Resolved<typeof CHART_COLOR_TOKENS>;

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
    Object.entries(tree).map(([name, entry]) =>
      [name, typeof entry === 'string' ? resolve(entry, colorMode) : resolveTree(entry, colorMode)]),
  ) as Resolved<Tree>;

export const getChartColors = (colorMode: ColorMode, palette?: ChartPalette): ChartColors => ({
  ...resolveTree(CHART_COLOR_TOKENS, colorMode),
  ...(palette && { bullish: palette.bullish, bearish: palette.bearish, background: palette.background, grid: palette.grid }),
});

export const getPnLColor = (value: number, colorMode: ColorMode = 'dark'): string => {
  if (value > 0) return resolve('trading.profit', colorMode);
  return resolve(value < 0 ? 'trading.loss' : 'trading.neutral', colorMode);
};
