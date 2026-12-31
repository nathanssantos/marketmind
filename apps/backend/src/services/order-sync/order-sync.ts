import { and, eq, inArray, or } from 'drizzle-orm';
import { db } from '../../db';
import { autoTradingConfig, orders, tradeExecutions, wallets, type TradeExecution, type Wallet } from '../../db/schema';
import { wasCancelledByTheApp } from '../executions/app-cancelled-orders';
import { BinanceIpBannedError, guardBinanceCall } from '../binance/binance-api-cache';
import { binanceErrorText, isOrderNotFound } from '../binance/binance-errors';
import { createBinanceFuturesClient, getOpenAlgoOrders, getPositions, isPaperWallet, type FuturesAlgoOrder } from '../binance/binance-futures-client';
import { getOpenOrders as getBinanceOpenOrders } from '../binance/binance-futures-orders';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { clearProtectionOrderIds, syncProtectionOrderIdFromExchange, type ProtectionOrderField } from '../executions/execution-manager';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import {
  openPendingEntryOfFilledAlgoOrder,
  readConditionalOrderOnExchange,
  storeFillDetailsOfFilledAlgoOrder,
  type AlgoOrderOnExchange,
} from './order-sync-conditional-orders';
import { linkOpenOrdersToEmptyLegs, type EmptyLegsRequest } from './order-sync-empty-legs';
import {
  assignProtectionOrders,
  collectPendingEntryOrderIds,
  collectProtectionAlgoOrderIds,
  collectTicketOrderIds,
  isAppOwnAlgoOrder,
  isConditionalOrderType,
  OPEN_ORDER_ROW_STATUS,
  protectionPriceMatchesExchange,
} from './order-sync-matching';
import { openPendingEntryOfFilledOrder } from './order-sync-missed-entry-fills';
import { belongsToReducedPosition, findReducedPositions, ReducedPositionWaits } from './order-sync-reduced-positions';
import { readSettledOrdersOfPendingEntries } from './order-sync-settled-entry-orders';
import { notifyProtectionGoneOnce, readProtectionDisappearance, wasProtectionReported, type ProtectionDisappearance } from './order-sync-vanished-protection';
import { cancelProtectionOrder } from '../protection/protection-orders';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import { isSideHeld } from '../user-stream/symbol-held';
import { getWebSocketService } from '../websocket';
export type {   FixedOrder, OrderSyncResult, OrderSyncServiceStartOptions } from './order-sync-types';
import { type FixedOrder, type OrderSyncResult, type OrderSyncServiceStartOptions, createEmptyOrderSyncResult } from './order-sync-types';

export class OrderSyncService {
  private isRunning = false;
  private syncInterval: ReturnType<typeof setInterval> | null = null;
  private autoCancelOrphans = false;
  private autoFixMismatches = false;
  private readonly algoOrdersSeenOpen = new Set<string>();
  private readonly reducedPositionWaits = new ReducedPositionWaits();

  async start(options?: OrderSyncServiceStartOptions): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    this.autoCancelOrphans = options?.autoCancelOrphans ?? false;
    this.autoFixMismatches = options?.autoFixMismatches ?? false;

    // 30s — was 5min. Faster reconciliation when the user-stream WS
    // loses an ORDER_TRADE_UPDATE event (reconnect gap, IP ban, etc.).
    // Each sync hits Binance for getOpenOrders + getOpenAlgoOrders +
    // getPositions per wallet (3 weights). 30s × 3 weights × N wallets
    // is well under the 1200/min Binance limit for typical use.
    this.syncInterval = setInterval(() => {
      void this.syncAllWallets();
    }, 30 * 1000);

    if (options?.delayFirstSync) {
      setTimeout(() => void this.syncAllWallets(), options.delayFirstSync);
    } else {
      await this.syncAllWallets();
    }
  }

  stop(): void {
    this.isRunning = false;

    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }

    logger.info('[OrderSync] Service stopped');
  }

  async syncAllWallets(): Promise<OrderSyncResult[]> {
    const results: OrderSyncResult[] = [];

    try {
      const allWallets = await db.select().from(wallets);
      const liveWallets = allWallets.filter(
        (w) =>
          !isPaperWallet(w) &&
          w.apiKeyEncrypted &&
          w.apiSecretEncrypted &&
          w.marketType === 'FUTURES'
      );

      for (const wallet of liveWallets) {
        try {
          const result = await this.syncWallet(wallet);
          results.push(result);

          const hasActionableIssues = result.orphanOrders.length > 0 || result.fixedOrders.length > 0 || result.cancelledOrphans > 0;
          if (hasActionableIssues) {
            logger.warn({
              walletId: wallet.id,
              walletName: wallet.name,
              orphanOrders: result.orphanOrders.length,
              fixedOrders: result.fixedOrders.length,
              cancelledOrphans: result.cancelledOrphans,
              orphanOrderDetails: result.orphanOrders,
              fixedOrderDetails: result.fixedOrders,
            }, '[OrderSync] Sync found issues');
          }
        } catch (error) {
          if (error instanceof BinanceIpBannedError) {
            logger.warn({ walletId: wallet.id }, '[OrderSync] Skipping wallet sync - IP banned');
            continue;
          }
          results.push({
            walletId: wallet.id,
            synced: false,
            orphanOrders: [],
            mismatchedOrders: [],
            fixedOrders: [],
            cancelledOrphans: 0,
            errors: [serializeError(error)],
          });
        }
      }

      const totalOrphans = results.reduce((sum, r) => sum + r.orphanOrders.length, 0);
      const totalMismatched = results.reduce((sum, r) => sum + r.mismatchedOrders.length, 0);
      const totalFixed = results.reduce((sum, r) => sum + r.fixedOrders.length, 0);
      const totalCancelled = results.reduce((sum, r) => sum + r.cancelledOrphans, 0);

      if ((totalOrphans > 0 || totalMismatched > 0 || totalFixed > 0) && liveWallets.length > 1) {
        logger.info({
          walletsChecked: liveWallets.length,
          totalOrphanOrders: totalOrphans,
          totalMismatchedOrders: totalMismatched,
          totalFixedOrders: totalFixed,
          totalCancelledOrphans: totalCancelled,
        }, '[OrderSync] All wallets sync completed');
      }
    } catch (error) {
      if (error instanceof BinanceIpBannedError) {
        logger.warn('[OrderSync] Skipping - IP banned');
        return results;
      }
      logger.error({ error: serializeError(error) }, '[OrderSync] Failed to sync wallets');
    }

    return results;
  }

  async syncWallet(wallet: Wallet): Promise<OrderSyncResult> {
    const result = createEmptyOrderSyncResult(wallet.id);

    try {
      const [walletConfig] = await db.select({ autoCancelOrphans: autoTradingConfig.autoCancelOrphans })
        .from(autoTradingConfig)
        .where(eq(autoTradingConfig.walletId, wallet.id))
        .limit(1);
      const effectiveAutoCancelOrphans = walletConfig?.autoCancelOrphans ?? this.autoCancelOrphans;

      const client = createBinanceFuturesClient(wallet);

      const [trackedExecutions, walletOpenOrderRows, exchangeOrders, exchangePositions, exchangeRegularOrders] = await Promise.all([
        db
          .select()
          .from(tradeExecutions)
          .where(
            and(
              eq(tradeExecutions.walletId, wallet.id),
              inArray(tradeExecutions.status, ['open', 'pending']),
              eq(tradeExecutions.marketType, 'FUTURES')
            )
          ),
        db
          .select({ orderId: orders.orderId, type: orders.type, status: orders.status })
          .from(orders)
          .where(and(eq(orders.walletId, wallet.id), eq(orders.status, OPEN_ORDER_ROW_STATUS))),
        getOpenAlgoOrders(client),
        getPositions(client, { walletId: wallet.id }),
        getBinanceOpenOrders(client),
      ]);

      await this.reconcileOrdersTable({
        wallet,
        binanceOpenOrders: exchangeRegularOrders,
        binanceOpenAlgos: exchangeOrders,
        pendingExecutions: trackedExecutions.filter((execution) => execution.status === 'pending'),
        exchangePositionAmounts: new Map(
          exchangePositions.map((position) => [position.symbol, parseFloat(position.positionAmt)])
        ),
      });

      for (const order of exchangeOrders) this.algoOrdersSeenOpen.add(order.algoId);

      const dbOpenPositions = trackedExecutions.filter((execution) => execution.status === 'open');
      const pendingEntryOrderIds = collectPendingEntryOrderIds(
        trackedExecutions.filter((execution) => execution.status === 'pending')
      );
      const algoOrdersExcludingPendingEntries = exchangeOrders.filter((order) => !pendingEntryOrderIds.has(order.algoId));

      const symbolsWithPositionOnExchange = new Set(
        exchangePositions.filter(p => parseFloat(p.positionAmt) !== 0).map(p => p.symbol)
      );

      const ticketOrderIds = collectTicketOrderIds(walletOpenOrderRows);
      const appOwnAlgoOrders = {
        protectionAlgoOrderIds: collectProtectionAlgoOrderIds(dbOpenPositions),
        pendingEntryOrderIds,
        ticketOrderIds,
        symbolsWithPosition: symbolsWithPositionOnExchange,
      };

      const exchangeOrdersBySymbol = new Map<string, FuturesAlgoOrder[]>();
      for (const order of algoOrdersExcludingPendingEntries) {
        const orders = exchangeOrdersBySymbol.get(order.symbol) ?? [];
        orders.push(order);
        exchangeOrdersBySymbol.set(order.symbol, orders);
      }

      for (const order of exchangeOrders) {
        if (!isAppOwnAlgoOrder(order, appOwnAlgoOrders)) {
          const hasPositionOnExchange = symbolsWithPositionOnExchange.has(order.symbol);

          result.orphanOrders.push({
            algoId: order.algoId,
            symbol: order.symbol,
            type: order.type,
            side: order.side,
            triggerPrice: order.triggerPrice ?? '',
            quantity: order.quantity,
            hasPositionOnExchange,
          });

          const shouldCancel = effectiveAutoCancelOrphans && !hasPositionOnExchange && isFuturesClientOrderIdIssuedByTheApp(order.clientAlgoId);

          if (shouldCancel) {
            try {
              await cancelProtectionOrder({
                wallet,
                symbol: order.symbol,
                marketType: 'FUTURES',
                algoId: order.algoId,
              });
              result.cancelledOrphans++;
              logger.info({ algoId: order.algoId, symbol: order.symbol }, '[OrderSync] Cancelled orphan order (no position on exchange)');
            } catch (cancelError) {
              logger.warn({ algoId: order.algoId, error: serializeError(cancelError) }, '[OrderSync] Failed to cancel orphan order');
            }
          } else if (effectiveAutoCancelOrphans && hasPositionOnExchange) {
            logger.warn(
              { algoId: order.algoId, symbol: order.symbol },
              '[OrderSync] Orphan order has position on exchange - NOT cancelling (database may be out of sync)'
            );
          }
        }
      }

      const algoOrderIsOpen = (algoId: string, symbol: string, type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'): boolean =>
        (exchangeOrdersBySymbol.get(symbol) ?? []).some((order) => order.algoId === algoId && order.type === type);
      const adoption = {
        orders: algoOrdersExcludingPendingEntries.filter((order) => !ticketOrderIds.has(order.algoId)),
        linkedAlgoIds: appOwnAlgoOrders.protectionAlgoOrderIds,
      };
      const reducedPositions = findReducedPositions(dbOpenPositions, exchangePositions);
      this.reducedPositionWaits.count(wallet.id, reducedPositions);
      const tradesToCheck = dbOpenPositions.filter((trade) => !belongsToReducedPosition(trade, reducedPositions));
      if (this.autoFixMismatches) {
        await this.reportProtectionGoneFrom({ client, trades: dbOpenPositions.filter((trade) => belongsToReducedPosition(trade, reducedPositions)), algoOrderIsOpen });
      }
      const stopToAdoptByTradeId = assignProtectionOrders({
        ...adoption,
        type: 'STOP_MARKET',
        trades: tradesToCheck.filter((trade) => trade.stopLossAlgoId && !algoOrderIsOpen(trade.stopLossAlgoId, trade.symbol, 'STOP_MARKET')),
      });
      const targetToAdoptByTradeId = assignProtectionOrders({
        ...adoption,
        type: 'TAKE_PROFIT_MARKET',
        trades: tradesToCheck.filter((trade) => trade.takeProfitAlgoId && !algoOrderIsOpen(trade.takeProfitAlgoId, trade.symbol, 'TAKE_PROFIT_MARKET')),
      });

      for (const position of tradesToCheck) {
        const { symbol } = position;
        const exchangeOrdersForSymbol = exchangeOrdersBySymbol.get(symbol) ?? [];

        if (position.stopLossAlgoId) {
          const slOrder = exchangeOrdersForSymbol.find(
            (o) => o.algoId === position.stopLossAlgoId && o.type === 'STOP_MARKET'
          );

          if (!slOrder) {
            const anySlOrder = stopToAdoptByTradeId.get(position.id);

            if (this.autoFixMismatches && anySlOrder) {
              try {
                const written = await syncProtectionOrderIdFromExchange(
                  position.id,
                  'stopLoss',
                  anySlOrder.algoId,
                  parseFloat(anySlOrder.triggerPrice ?? '0'),
                  { stopLoss: position.stopLossAlgoId }
                );
                this.recordProtectionFix({
                  result,
                  written,
                  appliedLog: '[OrderSync] Auto-fixed SL order ID from exchange',
                  fix: {
                    executionId: position.id,
                    symbol,
                    field: 'stopLoss',
                    oldAlgoId: position.stopLossAlgoId,
                    oldTriggerPrice: position.stopLoss,
                    newAlgoId: anySlOrder.algoId,
                    newTriggerPrice: anySlOrder.triggerPrice ?? '',
                  },
                });
              } catch (fixError) {
                logger.warn({ executionId: position.id, error: serializeError(fixError) }, '[OrderSync] Failed to auto-fix SL order');
                result.mismatchedOrders.push({
                  executionId: position.id,
                  symbol,
                  field: 'stopLoss',
                  dbValue: position.stopLoss ? parseFloat(position.stopLoss) : null,
                  dbAlgoId: position.stopLossAlgoId,
                  exchangeAlgoId: null,
                  exchangeTriggerPrice: null,
                });
              }
            } else if (this.autoFixMismatches) {
              try {
                await this.clearVanishedProtection({
                  result,
                  client,
                  position,
                  field: 'stopLoss',
                  algoId: position.stopLossAlgoId,
                  positionIsOnExchange: symbolsWithPositionOnExchange.has(symbol),
                });
              } catch (fixError) {
                logger.warn({ executionId: position.id, error: serializeError(fixError) }, '[OrderSync] Failed to clear SL order ID');
                result.mismatchedOrders.push({
                  executionId: position.id,
                  symbol,
                  field: 'stopLoss',
                  dbValue: position.stopLoss ? parseFloat(position.stopLoss) : null,
                  dbAlgoId: position.stopLossAlgoId,
                  exchangeAlgoId: null,
                  exchangeTriggerPrice: null,
                });
              }
            } else {
              result.mismatchedOrders.push({
                executionId: position.id,
                symbol,
                field: 'stopLoss',
                dbValue: position.stopLoss ? parseFloat(position.stopLoss) : null,
                dbAlgoId: position.stopLossAlgoId,
                exchangeAlgoId: null,
                exchangeTriggerPrice: null,
              });
            }
          } else {
            const dbSL = position.stopLoss ? parseFloat(position.stopLoss) : 0;
            const exchangeSL = parseFloat(slOrder.triggerPrice ?? '0');
            if (!(await this.protectionPriceIsInSync({ symbol, storedPrice: dbSL, exchangeTriggerPrice: exchangeSL }))) {
              if (this.autoFixMismatches) {
                try {
                  const written = await syncProtectionOrderIdFromExchange(
                    position.id,
                    'stopLoss',
                    slOrder.algoId,
                    exchangeSL,
                    { stopLoss: position.stopLossAlgoId }
                  );
                  this.recordProtectionFix({
                    result,
                    written,
                    appliedLog: '[OrderSync] Auto-fixed SL trigger price from exchange',
                    fix: {
                      executionId: position.id,
                      symbol,
                      field: 'stopLoss',
                      oldAlgoId: position.stopLossAlgoId,
                      oldTriggerPrice: position.stopLoss,
                      newAlgoId: slOrder.algoId,
                      newTriggerPrice: slOrder.triggerPrice ?? '',
                    },
                  });
                } catch (fixError) {
                  logger.warn({ executionId: position.id, error: serializeError(fixError) }, '[OrderSync] Failed to auto-fix SL trigger price');
                  result.mismatchedOrders.push({
                    executionId: position.id,
                    symbol,
                    field: 'stopLoss',
                    dbValue: dbSL,
                    dbAlgoId: position.stopLossAlgoId,
                    exchangeAlgoId: slOrder.algoId,
                    exchangeTriggerPrice: slOrder.triggerPrice ?? null,
                  });
                }
              } else {
                result.mismatchedOrders.push({
                  executionId: position.id,
                  symbol,
                  field: 'stopLoss',
                  dbValue: dbSL,
                  dbAlgoId: position.stopLossAlgoId,
                  exchangeAlgoId: slOrder.algoId,
                  exchangeTriggerPrice: slOrder.triggerPrice ?? null,
                });
              }
            }
          }
        }

        if (position.takeProfitAlgoId) {
          const tpOrder = exchangeOrdersForSymbol.find(
            (o) => o.algoId === position.takeProfitAlgoId && o.type === 'TAKE_PROFIT_MARKET'
          );

          if (!tpOrder) {
            const anyTpOrder = targetToAdoptByTradeId.get(position.id);

            if (this.autoFixMismatches && anyTpOrder) {
              try {
                const written = await syncProtectionOrderIdFromExchange(
                  position.id,
                  'takeProfit',
                  anyTpOrder.algoId,
                  parseFloat(anyTpOrder.triggerPrice ?? '0'),
                  { takeProfit: position.takeProfitAlgoId }
                );
                this.recordProtectionFix({
                  result,
                  written,
                  appliedLog: '[OrderSync] Auto-fixed TP order ID from exchange',
                  fix: {
                    executionId: position.id,
                    symbol,
                    field: 'takeProfit',
                    oldAlgoId: position.takeProfitAlgoId,
                    oldTriggerPrice: position.takeProfit,
                    newAlgoId: anyTpOrder.algoId,
                    newTriggerPrice: anyTpOrder.triggerPrice ?? '',
                  },
                });
              } catch (fixError) {
                logger.warn({ executionId: position.id, error: serializeError(fixError) }, '[OrderSync] Failed to auto-fix TP order');
                result.mismatchedOrders.push({
                  executionId: position.id,
                  symbol,
                  field: 'takeProfit',
                  dbValue: position.takeProfit ? parseFloat(position.takeProfit) : null,
                  dbAlgoId: position.takeProfitAlgoId,
                  exchangeAlgoId: null,
                  exchangeTriggerPrice: null,
                });
              }
            } else if (this.autoFixMismatches) {
              try {
                await this.clearVanishedProtection({
                  result,
                  client,
                  position,
                  field: 'takeProfit',
                  algoId: position.takeProfitAlgoId,
                  positionIsOnExchange: symbolsWithPositionOnExchange.has(symbol),
                });
              } catch (fixError) {
                logger.warn({ executionId: position.id, error: serializeError(fixError) }, '[OrderSync] Failed to clear TP order ID');
                result.mismatchedOrders.push({
                  executionId: position.id,
                  symbol,
                  field: 'takeProfit',
                  dbValue: position.takeProfit ? parseFloat(position.takeProfit) : null,
                  dbAlgoId: position.takeProfitAlgoId,
                  exchangeAlgoId: null,
                  exchangeTriggerPrice: null,
                });
              }
            } else {
              result.mismatchedOrders.push({
                executionId: position.id,
                symbol,
                field: 'takeProfit',
                dbValue: position.takeProfit ? parseFloat(position.takeProfit) : null,
                dbAlgoId: position.takeProfitAlgoId,
                exchangeAlgoId: null,
                exchangeTriggerPrice: null,
              });
            }
          } else {
            const dbTP = position.takeProfit ? parseFloat(position.takeProfit) : 0;
            const exchangeTP = parseFloat(tpOrder.triggerPrice ?? '0');
            if (!(await this.protectionPriceIsInSync({ symbol, storedPrice: dbTP, exchangeTriggerPrice: exchangeTP }))) {
              if (this.autoFixMismatches) {
                try {
                  const written = await syncProtectionOrderIdFromExchange(
                    position.id,
                    'takeProfit',
                    tpOrder.algoId,
                    exchangeTP,
                    { takeProfit: position.takeProfitAlgoId }
                  );
                  this.recordProtectionFix({
                    result,
                    written,
                    appliedLog: '[OrderSync] Auto-fixed TP trigger price from exchange',
                    fix: {
                      executionId: position.id,
                      symbol,
                      field: 'takeProfit',
                      oldAlgoId: position.takeProfitAlgoId,
                      oldTriggerPrice: position.takeProfit,
                      newAlgoId: tpOrder.algoId,
                      newTriggerPrice: tpOrder.triggerPrice ?? '',
                    },
                  });
                } catch (fixError) {
                  logger.warn({ executionId: position.id, error: serializeError(fixError) }, '[OrderSync] Failed to auto-fix TP trigger price');
                  result.mismatchedOrders.push({
                    executionId: position.id,
                    symbol,
                    field: 'takeProfit',
                    dbValue: dbTP,
                    dbAlgoId: position.takeProfitAlgoId,
                    exchangeAlgoId: tpOrder.algoId,
                    exchangeTriggerPrice: tpOrder.triggerPrice ?? null,
                  });
                }
              } else {
                result.mismatchedOrders.push({
                  executionId: position.id,
                  symbol,
                  field: 'takeProfit',
                  dbValue: dbTP,
                  dbAlgoId: position.takeProfitAlgoId,
                  exchangeAlgoId: tpOrder.algoId,
                  exchangeTriggerPrice: tpOrder.triggerPrice ?? null,
                });
              }
            }
          }
        }
      }

      if (this.autoFixMismatches) {
        await this.linkEmptyLegs({ result, client, openAlgoOrders: exchangeOrders, positions: exchangePositions, reducedPositions });
      }

      const dangerousOrphans = result.orphanOrders.filter((o) => !o.hasPositionOnExchange);
      if (dangerousOrphans.length > 0) {
        const wsService = getWebSocketService();
        if (wsService) {
          wsService.emitRiskAlert(wallet.id, {
            type: 'ORPHAN_ORDERS',
            level: 'warning',
            symbol: dangerousOrphans.map((o) => o.symbol).join(', '),
            message: `${dangerousOrphans.length} orphan order(s) found on Binance with no open position.${effectiveAutoCancelOrphans ? ` ${result.cancelledOrphans} cancelled automatically.` : ' Manual review recommended.'}`,
            data: { orphanOrders: dangerousOrphans },
            timestamp: Date.now(),
          });
        }
      }

      if (result.mismatchedOrders.length > 0) {
        const wsService = getWebSocketService();
        if (wsService) {
          wsService.emitRiskAlert(wallet.id, {
            type: 'ORDER_MISMATCH',
            level: 'warning',
            symbol: result.mismatchedOrders.map((o) => o.symbol).join(', '),
            message: `${result.mismatchedOrders.length} order(s) have mismatched data between database and exchange.`,
            data: { mismatchedOrders: result.mismatchedOrders },
            timestamp: Date.now(),
          });
        }
      }
    } catch (error) {
      if (error instanceof BinanceIpBannedError) {
        logger.warn({ walletId: wallet.id }, '[OrderSync] Skipping wallet sync - IP banned');
        return result;
      }
      const errorMsg = serializeError(error);
      result.synced = false;
      result.errors.push(errorMsg);
      logger.error({ walletId: wallet.id, error: errorMsg }, '[OrderSync] Failed to sync wallet orders');
    }

    return result;
  }

  private async linkEmptyLegs({ result, ...request }: { result: OrderSyncResult } & Omit<EmptyLegsRequest, 'walletId'>): Promise<void> {
    try {
      const { links } = await linkOpenOrdersToEmptyLegs({ ...request, walletId: result.walletId });
      for (const { trade, field, order } of links) {
        this.recordProtectionFix({
          result,
          written: true,
          appliedLog: '[OrderSync] Open order on the exchange linked to the trade that had no order on that leg',
          fix: {
            executionId: trade.id,
            symbol: trade.symbol,
            field,
            oldAlgoId: null,
            oldTriggerPrice: trade[field],
            newAlgoId: order.algoId,
            newTriggerPrice: order.triggerPrice ?? '',
          },
        });
      }
    } catch (error) {
      if (error instanceof BinanceIpBannedError) throw error;
      logger.warn({ walletId: result.walletId, error: serializeError(error) }, '[OrderSync] Trades without a stop or target could not be checked against the open orders');
    }
  }

  private async clearVanishedProtection({ result, client, position, field, algoId, positionIsOnExchange }: {
    result: OrderSyncResult;
    client: ReturnType<typeof createBinanceFuturesClient>;
    position: TradeExecution;
    field: ProtectionOrderField;
    algoId: string;
    positionIsOnExchange: boolean;
  }): Promise<void> {
    const disappearance = await readProtectionDisappearance({ client, algoId, seenOpenByThisProcess: this.algoOrdersSeenOpen.has(algoId) });
    const report = positionIsOnExchange ? await this.readWhetherToReport({ client, position, algoId, disappearance }) : 'NOT_NEEDED';
    if (disappearance === 'NOT_CONFIRMED' || report === 'NOT_CONFIRMED') return;

    const written = await clearProtectionOrderIds(position.id, field, { [field]: algoId });
    if (written) binancePriceStreamService.invalidateExecutionCache(position.symbol);
    this.recordProtectionFix({
      result,
      written,
      appliedLog: `[OrderSync] Cleared stale ${field === 'stopLoss' ? 'SL' : 'TP'} order ID (no matching order on exchange)`,
      fix: {
        executionId: position.id,
        symbol: position.symbol,
        field,
        oldAlgoId: algoId,
        oldTriggerPrice: position[field],
        newAlgoId: '',
        newTriggerPrice: '',
      },
    });

    if (written && report === 'NEEDED') notifyProtectionGoneOnce({ position, field, orderId: algoId });
  }

  private async readWhetherToReport({ client, position: { walletId, symbol, side }, algoId, disappearance }: {
    client: ReturnType<typeof createBinanceFuturesClient>;
    position: TradeExecution;
    algoId: string;
    disappearance: ProtectionDisappearance;
  }): Promise<'NEEDED' | 'NOT_NEEDED' | 'NOT_CONFIRMED'> {
    if (disappearance === 'NOT_CONFIRMED') return 'NOT_CONFIRMED';
    if (disappearance === 'TRIGGERED' || wasCancelledByTheApp({ symbol, orderId: algoId })) return 'NOT_NEEDED';
    if (disappearance === 'WHILE_THE_APP_WAS_CLOSED') return 'NEEDED';
    try {
      return await isSideHeld({ apiClient: client, walletId, symbol, side }) ? 'NEEDED' : 'NOT_NEEDED';
    } catch (error) {
      logger.warn({ walletId, symbol, algoId, error: serializeError(error) }, '[OrderSync] Position of a vanished protection order could not be read — link kept');
      return 'NOT_CONFIRMED';
    }
  }

  private async reportProtectionGoneFrom({ client, trades, algoOrderIsOpen }: {
    client: ReturnType<typeof createBinanceFuturesClient>;
    trades: readonly TradeExecution[];
    algoOrderIsOpen: (algoId: string, symbol: string, type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET') => boolean;
  }): Promise<void> {
    for (const position of trades) {
      const legs = [
        { field: 'stopLoss', algoId: position.stopLossAlgoId, type: 'STOP_MARKET' },
        { field: 'takeProfit', algoId: position.takeProfitAlgoId, type: 'TAKE_PROFIT_MARKET' },
      ] as const;
      for (const { field, algoId, type } of legs) {
        if (!algoId || wasProtectionReported({ walletId: position.walletId, orderId: algoId }) || algoOrderIsOpen(algoId, position.symbol, type)) continue;
        const disappearance = await readProtectionDisappearance({ client, algoId, seenOpenByThisProcess: this.algoOrdersSeenOpen.has(algoId) });
        const report = await this.readWhetherToReport({ client, position, algoId, disappearance });
        if (report === 'NEEDED') notifyProtectionGoneOnce({ position, field, orderId: algoId });
      }
    }
  }

  private recordProtectionFix({ result, written, appliedLog, fix }: {
    result: OrderSyncResult;
    written: boolean;
    appliedLog: string;
    fix: FixedOrder;
  }): void {
    if (!written) {
      logger.info(fix, '[OrderSync] Protection changed since the snapshot — fix skipped');
      return;
    }

    result.fixedOrders.push(fix);
    logger.info(fix, appliedLog);
  }

  private async protectionPriceIsInSync({ symbol, storedPrice, exchangeTriggerPrice }: {
    symbol: string;
    storedPrice: number;
    exchangeTriggerPrice: number;
  }): Promise<boolean> {
    if (protectionPriceMatchesExchange({ storedPrice, exchangeTriggerPrice })) return true;

    const symbolFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
    return protectionPriceMatchesExchange({
      storedPrice,
      exchangeTriggerPrice,
      tickSize: symbolFilters.get(symbol)?.tickSize,
    });
  }

  /**
   * Mark DB orders that no longer exist on Binance as EXPIRED.
   * Without this, orders accumulate forever in NEW status whenever the
   * user-stream loses an ORDER_TRADE_UPDATE event (reconnect gap, ban
   * window, server restart). 11k+ stale rows had built up in one wallet
   * by 2026-05-07. Runs as part of the normal periodic sync — covers
   * regular orders + algo (STOP_MARKET / TAKE_PROFIT_MARKET) orders.
   */
  private async reconcileOrdersTable({ wallet, binanceOpenOrders, binanceOpenAlgos, pendingExecutions, exchangePositionAmounts }: {
    wallet: Wallet;
    binanceOpenOrders: readonly { orderId: number | string }[];
    binanceOpenAlgos: readonly FuturesAlgoOrder[];
    pendingExecutions: readonly TradeExecution[];
    exchangePositionAmounts: ReadonlyMap<string, number>;
  }): Promise<void> {
    const walletId = wallet.id;
    const liveIds = new Set<string>([
      ...binanceOpenOrders.map((o) => String(o.orderId)),
      ...binanceOpenAlgos.map((a) => String(a.algoId)),
    ]);

    const dbActiveOrders = await db
      .select({ orderId: orders.orderId, symbol: orders.symbol, type: orders.type })
      .from(orders)
      .where(
        and(
          eq(orders.walletId, walletId),
          or(eq(orders.status, 'NEW'), eq(orders.status, 'PARTIALLY_FILLED')),
        ),
      );

    const activeOrderIds = new Set(dbActiveOrders.map((order) => order.orderId));
    const settledOrdersOfPendingEntries = await readSettledOrdersOfPendingEntries({ walletId, pendingExecutions, activeOrderIds });
    const staleRows = [...dbActiveOrders, ...settledOrdersOfPendingEntries].filter((r) => !liveIds.has(r.orderId));
    if (staleRows.length === 0) return;

    // For each stale order, query Binance for the actual final status.
    // Earlier this just bulk-set everything to EXPIRED — but a stale
    // DB row can mean three different things in reality:
    //   FILLED   — order executed (the user-stream event was lost)
    //   CANCELED — user cancelled
    //   EXPIRED  — GTC time-in-force timeout
    // Marking a FILLED order as EXPIRED produced misleading toasts
    // ("order expired" when it was actually executed) and left
    // tradeExecution rows in a stale state. Now we resolve each
    // staleId individually via getOrder → real status. Bounded by
    // current backlog; in practice 0–3 stale orders per wallet.
    const client = createBinanceFuturesClient(wallet);
    let fixed = 0;
    const settledAs = { FILLED: 0, CANCELED: 0, EXPIRED: 0 };
    const wsService = getWebSocketService();

    let skippedStillLive = 0;
    for (const row of staleRows) {
      let realStatus: 'FILLED' | 'CANCELED' | 'EXPIRED' | 'STILL_LIVE' = 'EXPIRED';
      let avgPrice = '0';
      let executedQty = '0';
      let lastChangedAt = 0;
      let filledAlgoOrder: AlgoOrderOnExchange | undefined;
      try {
        const conditionalOrder = isConditionalOrderType(row.type)
          ? await readConditionalOrderOnExchange({ client, walletId, row })
          : null;
        const order = conditionalOrder ?? await guardBinanceCall(() => client.getOrder({ symbol: row.symbol, orderId: Number(row.orderId) }));
        filledAlgoOrder = conditionalOrder?.filledAlgoOrder;
        const binanceStatus = String(order.status ?? '').toUpperCase();
        avgPrice = String(order.avgPrice ?? '0');
        executedQty = String(order.executedQty ?? '0');
        lastChangedAt = Number(order.updateTime ?? 0);
        if (binanceStatus === 'FILLED') {
          realStatus = 'FILLED';
        } else if (binanceStatus === 'CANCELED') {
          realStatus = 'CANCELED';
        } else if (binanceStatus === 'NEW' || binanceStatus === 'PARTIALLY_FILLED') {
          // The order was placed AFTER `binanceOpenOrders` was fetched
          // — i.e. the snapshot for `liveIds` is stale by a few hundred
          // ms. Binance still considers the order live; we must NOT
          // mark it EXPIRED. Skip and let the next reconcile cycle
          // pick it up cleanly. Without this guard, every fresh order
          // created on the chart was being EXPIRED ~30s after creation
          // because the periodic reconcile races user submission.
          realStatus = 'STILL_LIVE';
          skippedStillLive++;
        } else if (binanceStatus === 'EXPIRED' || binanceStatus === 'REJECTED') {
          realStatus = 'EXPIRED';
        } else {
          // Unknown Binance status — be conservative and don't mark
          // EXPIRED, since misclassifying a still-live order has worse
          // UX than leaving it for the next cycle.
          logger.warn(
            { walletId, orderId: row.orderId, symbol: row.symbol, binanceStatus },
            '[OrderSync] Unknown Binance status for stale orderId — skipping',
          );
          realStatus = 'STILL_LIVE';
          skippedStillLive++;
        }
      } catch (err) {
        // getOrder can fail for two distinct reasons that need opposite
        // handling:
        //
        //   1. Order genuinely gone — "Unknown order" / "Order does not
        //      exist" / "Order is older than X days". Stamp EXPIRED so the
        //      stale row doesn't keep blocking the renderer's pending list.
        //
        //   2. Transient — rate limit (-1003), network blip, ban window,
        //      Binance 5xx. The order may very well be FILLED on Binance,
        //      we just can't see it right now. Stamping EXPIRED here was
        //      producing misleading "Order Expired" toasts for orders that
        //      had actually filled — the renderer's order-status diff fires
        //      the toast on NEW→EXPIRED transition without knowing the
        //      stamp was a fallback. Leave STILL_LIVE so the next reconcile
        //      cycle retries the lookup once the API recovers.
        // "older than" is order-history-specific (Binance "order too old to
        // query") — not a generic not-found, so kept alongside the classifier.
        const isOrderGone = isOrderNotFound(err) || binanceErrorText(err).includes('older than');
        if (isOrderGone) {
          logger.warn(
            { walletId, orderId: row.orderId, symbol: row.symbol, error: serializeError(err) },
            '[OrderSync] getOrder reports order not found — marking EXPIRED',
          );
          // realStatus already initialised to 'EXPIRED'
        } else {
          logger.warn(
            { walletId, orderId: row.orderId, symbol: row.symbol, error: serializeError(err) },
            '[OrderSync] getOrder transient failure — leaving STILL_LIVE for next reconcile cycle',
          );
          realStatus = 'STILL_LIVE';
          skippedStillLive++;
        }
      }

      if (realStatus === 'STILL_LIVE') continue;

      if (filledAlgoOrder && !(await openPendingEntryOfFilledAlgoOrder({ walletId, algoOrder: filledAlgoOrder, executedQty, avgPrice }))) {
        skippedStillLive++;
        continue;
      }

      const orderFilledCompletely = realStatus === 'FILLED';
      const executedSomething = parseFloat(executedQty) > 0;
      if (!isConditionalOrderType(row.type) && (orderFilledCompletely || executedSomething)) {
        const entryOpening = await openPendingEntryOfFilledOrder({
          walletId,
          symbol: row.symbol,
          orderId: row.orderId,
          executedQty,
          avgPrice,
          lastChangedAt,
          exchangePositionAmount: exchangePositionAmounts.get(row.symbol) ?? 0,
        });
        if (entryOpening === 'LEFT_PENDING') {
          skippedStillLive++;
          continue;
        }
        if (entryOpening === 'OPENED') realStatus = 'FILLED';
      }

      const updateValues: { status: string; updateTime: number; avgPrice?: string; executedQty?: string } = {
        status: realStatus,
        updateTime: Date.now(),
      };
      if (realStatus === 'FILLED') {
        updateValues.avgPrice = avgPrice;
        updateValues.executedQty = executedQty;
      }

      await db
        .update(orders)
        .set(updateValues)
        .where(
          and(
            eq(orders.walletId, walletId),
            eq(orders.orderId, row.orderId),
            or(eq(orders.status, 'NEW'), eq(orders.status, 'PARTIALLY_FILLED')),
          ),
        );

      // Cascade to any matching pending tradeExecution. Without this,
      // an EXPIRED / CANCELED order leaves its tradeExecution stuck at
      // 'pending' — and the renderer keeps showing the order line on
      // the chart. The handle-order-update WS path (CANCELED/EXPIRED/
      // REJECTED branch) does the same cascade for live events; this
      // covers the fallback path when WS missed the event.
      if (realStatus === 'CANCELED' || realStatus === 'EXPIRED') {
        const cancelledExecs = await db
          .update(tradeExecutions)
          .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
          .where(
            and(
              eq(tradeExecutions.walletId, walletId),
              eq(tradeExecutions.status, 'pending'),
              eq(tradeExecutions.entryOrderId, row.orderId),
            ),
          )
          .returning();
        if (cancelledExecs.length > 0 && wsService) {
          for (const exec of cancelledExecs) {
            wsService.emitOrderUpdate(walletId, { id: exec.id, status: 'cancelled' });
            wsService.emitPositionUpdate(walletId, exec);
          }
        }
      }

      // Emit so the renderer's optimistic cache patches the row to
      // its real final status WITHOUT waiting for a query refetch.
      // For FILLED specifically, this is what the user wants: the
      // chart line disappears immediately as the order completes.
      if (wsService) {
        if (realStatus === 'FILLED') {
          wsService.emitOrderUpdate(walletId, {
            orderId: row.orderId,
            symbol: row.symbol,
            status: 'FILLED',
            executedQty,
            avgPrice,
          });
        } else if (realStatus === 'CANCELED') {
          wsService.emitOrderCancelled(walletId, row.orderId);
        } else {
          wsService.emitOrderUpdate(walletId, {
            orderId: row.orderId,
            symbol: row.symbol,
            status: 'EXPIRED',
          });
        }
      }

      if (filledAlgoOrder) await storeFillDetailsOfFilledAlgoOrder({ walletId, algoOrder: filledAlgoOrder, executedQty, avgPrice });

      settledAs[realStatus] += 1;
      fixed++;
    }

    logger.info(
      { walletId, fixed, filled: settledAs.FILLED, canceled: settledAs.CANCELED, expired: settledAs.EXPIRED, skippedStillLive },
      '[OrderSync] Reconciled stale orders with real Binance status',
    );
  }

  async runOnce(options?: { autoCancelOrphans?: boolean; autoFixMismatches?: boolean }): Promise<OrderSyncResult[]> {
    const previousAutoCancelOrphans = this.autoCancelOrphans;
    const previousAutoFixMismatches = this.autoFixMismatches;

    if (options?.autoCancelOrphans !== undefined) {
      this.autoCancelOrphans = options.autoCancelOrphans;
    }
    if (options?.autoFixMismatches !== undefined) {
      this.autoFixMismatches = options.autoFixMismatches;
    }

    const results = await this.syncAllWallets();

    this.autoCancelOrphans = previousAutoCancelOrphans;
    this.autoFixMismatches = previousAutoFixMismatches;
    return results;
  }
}

export const orderSyncService = new OrderSyncService();
