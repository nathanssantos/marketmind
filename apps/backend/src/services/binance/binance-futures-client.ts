import type { FuturesAccount, FuturesLeverage, FuturesPosition, MarginType, PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { binanceApiCache, guardBinanceCall } from './binance-api-cache';
import {
  createBinanceFuturesClient,
  createBinanceFuturesClientForPrices,
  getWalletType,
  isPaperWallet,
} from './binance-client';
import { isBenignMarginTypeError } from './binance-errors';
import { logger, serializeError } from '../../logging/logger';

export {
  createBinanceFuturesClient,
  createBinanceFuturesClientForPrices,
  getWalletType,
  isPaperWallet,
};

export async function setLeverage(
  client: USDMClient,
  symbol: string,
  leverage: number
): Promise<FuturesLeverage> {
  try {
    const result = await guardBinanceCall(() => client.setLeverage({ symbol, leverage }));
    return {
      leverage: result.leverage,
      maxNotionalValue: String(result.maxNotionalValue),
      symbol: result.symbol,
    };
  } catch (error) {
    logger.error({ error: serializeError(error), symbol, leverage }, 'Failed to set leverage');
    throw error;
  }
}

export async function setMarginType(
  client: USDMClient,
  symbol: string,
  marginType: MarginType
): Promise<void> {
  try {
    await guardBinanceCall(() => client.setMarginType({ symbol, marginType }));
  } catch (error: unknown) {
    if (isBenignMarginTypeError(error)) return;
    logger.error({ error: serializeError(error), symbol, marginType }, 'Failed to set margin type');
    throw error;
  }
}

export async function modifyIsolatedPositionMargin(
  client: USDMClient,
  symbol: string,
  amount: number,
  type: '0' | '1',
  positionSide?: PositionSide | 'BOTH'
): Promise<{ amount: string; type: number; code: number; msg: string }> {
  try {
    const result = await guardBinanceCall(() => client.setIsolatedPositionMargin({
      symbol,
      amount,
      type,
      positionSide,
    }));
    logger.info(
      { symbol, amount, type: type === '1' ? 'ADD' : 'REDUCE', positionSide },
      '[Futures] Isolated margin modified successfully'
    );
    return {
      amount: String(result.amount),
      type: result.type,
      code: result.code,
      msg: result.msg,
    };
  } catch (error) {
    logger.error(
      { error: serializeError(error), symbol, amount, type },
      'Failed to modify isolated position margin'
    );
    throw error;
  }
}

interface LeverageInfo { leverage: number; isolated: boolean }

export interface SymbolConfigLite {
  symbol: string;
  marginType?: string;
  leverage?: string | number;
}

interface AccountPositionLite {
  symbol: string;
  positionSide: string;
  notional?: string | number;
  initialMargin?: string | number;
  isolatedWallet?: string | number;
  isolatedMargin?: string | number;
}

const isolatedMarginOf = ({ isolatedMargin }: Pick<AccountPositionLite, 'symbol' | 'isolatedMargin'>): string => String(isolatedMargin ?? 0);

const deriveLeverageFromMargin = (
  notional: string | number | undefined,
  initialMargin: string | number | undefined,
): number | undefined => {
  const n = Math.abs(Number(notional));
  const im = Number(initialMargin);
  if (!Number.isFinite(n) || !Number.isFinite(im) || im <= 0) return undefined;
  const computed = n / im;
  if (!Number.isFinite(computed) || computed <= 0) return undefined;
  return Math.round(computed);
};

const symbolConfigToInfo = (cfg: SymbolConfigLite): LeverageInfo | undefined => {
  const leverage = Number(cfg.leverage);
  if (!Number.isFinite(leverage) || leverage <= 0) return undefined;
  const isolated = (cfg.marginType ?? '').toUpperCase() === 'ISOLATED';
  return { leverage, isolated };
};

const marginTypeOf = (info: LeverageInfo | undefined): MarginType => (info?.isolated ? 'ISOLATED' : 'CROSSED');

const buildLeverageMapFromSymbolConfigs = (
  configs: readonly SymbolConfigLite[],
): Map<string, LeverageInfo> => {
  const bySymbol = new Map<string, LeverageInfo>();
  for (const cfg of configs) {
    const info = symbolConfigToInfo(cfg);
    if (!info) continue;
    bySymbol.set(cfg.symbol, info);
  }
  return bySymbol;
};

const accountPositionsIn = ({ positions }: { positions?: readonly AccountPositionLite[] }): readonly AccountPositionLite[] => positions ?? [];

const fallbackInfoFromAccountPosition = (ap: AccountPositionLite | undefined): LeverageInfo | undefined => {
  if (!ap) return undefined;
  const leverage = deriveLeverageFromMargin(ap.notional, ap.initialMargin);
  if (leverage === undefined) return undefined;
  const isolatedWallet = Number(ap.isolatedWallet);
  const isolatedMargin = Number(ap.isolatedMargin);
  const isolated = (Number.isFinite(isolatedWallet) && isolatedWallet > 0)
    || (Number.isFinite(isolatedMargin) && isolatedMargin > 0);
  return { leverage, isolated };
};

export const __resetSymbolConfigCache = (walletId?: string): void => {
  if (walletId) binanceApiCache.invalidate('SYMBOL_CONFIG', walletId);
};

const fetchSymbolConfigs = async (
  client: USDMClient,
  options?: { symbol?: string; walletId?: string },
): Promise<readonly SymbolConfigLite[]> => {
  if (options?.symbol) {
    return guardBinanceCall(() => client.getFuturesSymbolConfig({ symbol: options.symbol }));
  }
  const { walletId } = options ?? {};
  if (!walletId) {
    return guardBinanceCall(() => client.getFuturesSymbolConfig({}));
  }
  const cached = binanceApiCache.get('SYMBOL_CONFIG', walletId);
  if (cached) return cached;
  const configs = await guardBinanceCall(() => client.getFuturesSymbolConfig({}));
  binanceApiCache.set('SYMBOL_CONFIG', walletId, configs);
  return configs;
};

export async function getPositions(
  client: USDMClient,
  options?: { symbol?: string; walletId?: string }
): Promise<FuturesPosition[]> {
  try {
    const positionsV3 = await guardBinanceCall(() =>
      options?.symbol
        ? client.getPositionsV3({ symbol: options.symbol })
        : client.getPositionsV3()
    );
    const open = positionsV3.filter((p) => parseFloat(String(p.positionAmt)) !== 0);
    if (open.length === 0) return [];

    const [symbolConfigs, accountInfo] = await Promise.all([
      fetchSymbolConfigs(client, options),
      guardBinanceCall(() => client.getAccountInformationV3()),
    ]);
    const leverageMap = buildLeverageMapFromSymbolConfigs(symbolConfigs);
    const accountPositionsBySymbol = new Map<string, AccountPositionLite>(
      accountPositionsIn(accountInfo).map((p) => [p.symbol, p]),
    );

    return open.map((p) => {
      const info = leverageMap.get(p.symbol)
        ?? fallbackInfoFromAccountPosition(accountPositionsBySymbol.get(p.symbol));
      return {
        symbol: p.symbol,
        positionSide: p.positionSide,
        positionAmt: String(p.positionAmt),
        entryPrice: String(p.entryPrice),
        markPrice: String(p.markPrice || '0'),
        unrealizedPnl: String(p.unRealizedProfit),
        liquidationPrice: String(p.liquidationPrice),
        leverage: info?.leverage ?? 1,
        marginType: marginTypeOf(info),
        isolatedMargin: String(p.isolatedMargin),
        notional: String(p.notional),
        isolatedWallet: String(p.isolatedWallet),
        updateTime: p.updateTime,
      };
    });
  } catch (error) {
    logger.error({ error }, 'Failed to get futures positions');
    throw error;
  }
}

export class LeverageUnavailableError extends Error {
  constructor(public readonly symbol: string) {
    super(`Could not determine configured leverage for ${symbol}.`);
    this.name = 'LeverageUnavailableError';
  }
}

export async function getConfiguredLeverage(
  client: USDMClient,
  symbol: string
): Promise<number> {
  try {
    const configs = await fetchSymbolConfigs(client, { symbol });
    const cfg = configs.find((c) => c.symbol === symbol);
    if (cfg) {
      const info = symbolConfigToInfo(cfg);
      if (info) return info.leverage;
    }
    const accountInfo = await guardBinanceCall(() => client.getAccountInformationV3());
    const acctPos = accountPositionsIn(accountInfo).find((p) => p.symbol === symbol);
    const fallback = fallbackInfoFromAccountPosition(acctPos)?.leverage;
    if (fallback !== undefined) return fallback;
    throw new LeverageUnavailableError(symbol);
  } catch (error) {
    if (error instanceof LeverageUnavailableError) throw error;
    logger.error({ error: serializeError(error), symbol }, 'Failed to get configured leverage');
    throw error;
  }
}

export async function getPosition(
  client: USDMClient,
  symbol: string
): Promise<FuturesPosition | null> {
  try {
    const positions = await guardBinanceCall(() => client.getPositionsV3({ symbol }));
    const position = positions.find(
      (p) => p.symbol === symbol && parseFloat(String(p.positionAmt)) !== 0
    );

    if (!position) return null;

    const [symbolConfigs, accountInfo] = await Promise.all([
      fetchSymbolConfigs(client, { symbol }),
      guardBinanceCall(() => client.getAccountInformationV3()),
    ]);
    const leverageMap = buildLeverageMapFromSymbolConfigs(symbolConfigs);
    const accountPositionLite = accountPositionsIn(accountInfo).find((p) => p.symbol === symbol);
    const info = leverageMap.get(symbol) ?? fallbackInfoFromAccountPosition(accountPositionLite);

    return {
      symbol: position.symbol,
      positionSide: position.positionSide,
      positionAmt: String(position.positionAmt),
      entryPrice: String(position.entryPrice),
      breakEvenPrice: String(position.breakEvenPrice),
      markPrice: String(position.markPrice || '0'),
      unrealizedPnl: String(position.unRealizedProfit),
      liquidationPrice: String(position.liquidationPrice),
      leverage: info?.leverage ?? 1,
      marginType: marginTypeOf(info),
      isolatedMargin: String(position.isolatedMargin),
      notional: String(position.notional),
      isolatedWallet: String(position.isolatedWallet),
      updateTime: position.updateTime,
    };
  } catch (error) {
    logger.error({ error: serializeError(error), symbol }, 'Failed to get futures position');
    throw error;
  }
}

export async function getAccountInfo(client: USDMClient): Promise<FuturesAccount> {
  try {
    const [account, symbolConfigs] = await Promise.all([
      guardBinanceCall(() => client.getAccountInformationV3()),
      fetchSymbolConfigs(client),
    ]);
    const leverageMap = buildLeverageMapFromSymbolConfigs(symbolConfigs);
    return {
      feeTier: Number(account.feeTier),
      canTrade: account.canTrade,
      canDeposit: account.canDeposit,
      canWithdraw: account.canWithdraw,
      updateTime: Number(account.updateTime),
      totalInitialMargin: String(account.totalInitialMargin),
      totalMaintMargin: String(account.totalMaintMargin),
      totalWalletBalance: String(account.totalWalletBalance),
      totalUnrealizedProfit: String(account.totalUnrealizedProfit),
      totalMarginBalance: String(account.totalMarginBalance),
      totalPositionInitialMargin: String(account.totalPositionInitialMargin),
      totalOpenOrderInitialMargin: String(account.totalOpenOrderInitialMargin),
      totalCrossWalletBalance: String(account.totalCrossWalletBalance),
      totalCrossUnPnl: String(account.totalCrossUnPnl),
      availableBalance: String(account.availableBalance),
      maxWithdrawAmount: String(account.maxWithdrawAmount),
      assets: account.assets.map((a) => ({
        asset: a.asset,
        walletBalance: String(a.walletBalance),
        unrealizedProfit: String(a.unrealizedProfit),
        marginBalance: String(a.marginBalance),
        maintMargin: String(a.maintMargin),
        initialMargin: String(a.initialMargin),
        positionInitialMargin: String(a.positionInitialMargin),
        openOrderInitialMargin: String(a.openOrderInitialMargin),
        crossWalletBalance: String(a.crossWalletBalance),
        crossUnPnl: String(a.crossUnPnl),
        availableBalance: String(a.availableBalance),
        maxWithdrawAmount: String(a.maxWithdrawAmount),
        marginAvailable: a.marginAvailable,
        updateTime: a.updateTime,
      })),
      positions: account.positions
        .filter((p) => parseFloat(String(p.positionAmt)) !== 0)
        .map((p) => {
          const info = leverageMap.get(p.symbol) ?? fallbackInfoFromAccountPosition(p);
          return {
            symbol: p.symbol,
            positionSide: p.positionSide,
            positionAmt: String(p.positionAmt),
            entryPrice: String(p.entryPrice),
            markPrice: '0',
            unrealizedPnl: String(p.unrealizedProfit),
            liquidationPrice: '0',
            leverage: info?.leverage ?? 1,
            marginType: marginTypeOf(info),
            isolatedMargin: isolatedMarginOf(p),
            notional: String(p.notional),
            isolatedWallet: String(p.isolatedWallet),
            updateTime: p.updateTime,
          };
        }),
    };
  } catch (error) {
    logger.error({ error }, 'Failed to get futures account info');
    throw error;
  }
}

export type {  FuturesAlgoOrder } from '../../exchange/futures-client';
export type { IncomeHistoryRecord } from '../../exchange/futures-client';

export {
    cancelAllFuturesAlgoOrders,
    cancelAllFuturesOrders,
    cancelAllSymbolOrders,
    cancelFuturesAlgoOrder,
    cancelFuturesOrder,
    closePosition,
    findFuturesAlgoOrderByClientId,
    findFuturesOrderByClientId,
    getAlgoOrder,
    getOpenAlgoOrders,
    getOpenOrders,
    submitFuturesAlgoOrder,
    submitFuturesOrder,
} from './binance-futures-orders';

export {
    getAllTradeFeesForPosition,
    getIncomeHistory,
    getLastClosingTrade,
    getOrderEntryFee,
    getOrderFill,
    getRecentTrades,
    getSymbolLeverageBrackets,
} from './binance-futures-queries';
