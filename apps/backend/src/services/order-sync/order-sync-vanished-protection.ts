import type { USDMClient } from 'binance';
import type { TradeExecution } from '../../db/schema';
import { rememberWithinLimit } from '../../utils/remember-within-limit';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { binanceErrorText, isOrderNotFound } from '../binance/binance-errors';
import { getBinanceTimeOffset } from '../binance/binance-time-sync';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { logger, serializeError } from '../../logging/logger';
import { tellTheScreen } from '../executions/stored-execution-broadcast';

export type ProtectionDisappearance = 'WHILE_THE_APP_WAS_CLOSED' | 'WHILE_THE_APP_WAS_OPEN' | 'TRIGGERED' | 'NOT_CONFIRMED';

const MILLISECONDS_PER_SECOND = 1000;
const REPORTS_REMEMBERED = 1_000;
const ORDER_TOO_OLD_TO_READ = 'older than';
const STATUSES_OF_AN_OPEN_ORDER: ReadonlySet<string> = new Set(['NEW', 'TRIGGERING']);
const STATUSES_OF_AN_ORDER_TAKEN_OFF: ReadonlySet<string> = new Set(['CANCELED', 'EXPIRED', 'REJECTED']);

const protectionReported = new Set<string>();

const NOTICE_BY_FIELD = {
  stopLoss: { key: 'stopNoLongerOnExchange', title: 'Stop loss no longer on the exchange', protection: 'stop loss' },
  takeProfit: { key: 'targetNoLongerOnExchange', title: 'Take profit no longer on the exchange', protection: 'take profit' },
} as const;

const exchangeTimeWhenTheAppStarted = (): number =>
  Date.now() - process.uptime() * MILLISECONDS_PER_SECOND + getBinanceTimeOffset();

export const readProtectionDisappearance = async ({ client, algoId, seenOpenByThisProcess }: {
  client: USDMClient;
  algoId: string;
  seenOpenByThisProcess: boolean;
}): Promise<ProtectionDisappearance> => {
  try {
    const order = await guardBinanceCall(() => client.getAlgoOrder({ algoId: Number(algoId) }));
    const status = String(order.algoStatus);
    if (STATUSES_OF_AN_OPEN_ORDER.has(status)) return 'NOT_CONFIRMED';
    if (!STATUSES_OF_AN_ORDER_TAKEN_OFF.has(status)) return 'TRIGGERED';
    return Number(order.updateTime) < exchangeTimeWhenTheAppStarted() ? 'WHILE_THE_APP_WAS_CLOSED' : 'WHILE_THE_APP_WAS_OPEN';
  } catch (error) {
    if (isOrderNotFound(error) || binanceErrorText(error).includes(ORDER_TOO_OLD_TO_READ)) {
      return seenOpenByThisProcess ? 'WHILE_THE_APP_WAS_OPEN' : 'WHILE_THE_APP_WAS_CLOSED';
    }
    logger.warn({ algoId, error: serializeError(error) }, '[OrderSync] Linked protection order missing from the open orders could not be read — link kept');
    return 'NOT_CONFIRMED';
  }
};

interface ProtectionOfAWallet {
  walletId: string;
  orderId: string;
}

const reportedKeyOf = ({ walletId, orderId }: ProtectionOfAWallet): string => `${walletId}:${orderId}`;

export const markProtectionReported = (order: ProtectionOfAWallet): void =>
  rememberWithinLimit({ remembered: protectionReported, value: reportedKeyOf(order), limit: REPORTS_REMEMBERED });

export const wasProtectionReported = (order: ProtectionOfAWallet): boolean => protectionReported.has(reportedKeyOf(order));

export const notifyProtectionGoneOnce = ({ position, field, orderId }: {
  position: Pick<TradeExecution, 'walletId' | 'symbol' | 'stopLoss' | 'takeProfit'>;
  field: ProtectionOrderField;
  orderId: string;
}): void => {
  const { walletId, symbol } = position;
  if (wasProtectionReported({ walletId, orderId })) return;
  markProtectionReported({ walletId, orderId });
  const storedPrice = position[field];
  if (!storedPrice) return;

  const { key, title, protection } = NOTICE_BY_FIELD[field];
  const price = parseFloat(storedPrice).toString();
  tellTheScreen(walletId, (socket) => socket.emitNotification(walletId, {
    type: 'warning',
    title,
    message: `${symbol}: the ${protection} at ${price} is not on the exchange anymore. If you did not remove it, set it again.`,
    translation: { key, params: { symbol, price } },
  }));
};
