import { logger } from '../../logging/logger';
import { handleAccountUpdate, handleConditionalOrderReject, handleConfigUpdate, handleMarginCall } from './handle-account-events';
import { handleAlgoOrderUpdate } from './handle-algo-update';
import { handleOrderUpdate } from './handle-order-update';
import type {
  FuturesAccountConfigUpdate,
  FuturesAccountUpdate,
  FuturesAlgoOrderUpdate,
  FuturesConditionalOrderReject,
  FuturesMarginCall,
  FuturesOrderUpdate,
  UserStreamContext,
} from './types';

interface UserEvent {
  ctx: UserStreamContext;
  walletId: string;
  eventType: string;
  message: unknown;
}

type EventHandler = (event: UserEvent) => Promise<void> | void;

const ignoreNonEssential: EventHandler = ({ walletId, eventType }) =>
  logger.trace({ walletId, eventType }, '[FuturesUserStream] Known non-essential event — ignored');

const HANDLERS: Partial<Record<string, EventHandler>> = {
  ORDER_TRADE_UPDATE: ({ ctx, walletId, message }) => handleOrderUpdate(ctx, walletId, message as FuturesOrderUpdate),
  ACCOUNT_UPDATE: ({ ctx, walletId, message }) => handleAccountUpdate(ctx, walletId, message as FuturesAccountUpdate),
  MARGIN_CALL: ({ ctx, walletId, message }) => handleMarginCall(ctx, walletId, message as FuturesMarginCall),
  ACCOUNT_CONFIG_UPDATE: ({ ctx, walletId, message }) => handleConfigUpdate(ctx, walletId, message as FuturesAccountConfigUpdate),
  ALGO_UPDATE: ({ ctx, walletId, message }) => handleAlgoOrderUpdate(ctx, walletId, message as FuturesAlgoOrderUpdate),
  CONDITIONAL_ORDER_TRIGGER_REJECT: ({ ctx, walletId, message }) =>
    handleConditionalOrderReject(ctx, walletId, message as FuturesConditionalOrderReject),
  TRADE_LITE: ignoreNonEssential,
  STRATEGY_UPDATE: ignoreNonEssential,
  GRID_UPDATE: ignoreNonEssential,
};

export const dispatchUserEvent = (event: UserEvent): void => {
  const handler = HANDLERS[event.eventType];
  if (!handler) {
    logger.warn({ walletId: event.walletId, eventType: event.eventType }, '[FuturesUserStream] Unhandled event type');
    return;
  }
  void handler(event);
};
