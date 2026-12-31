import { TRPCError } from '@trpc/server';
import { BinanceIpBannedError, BinanceNetworkOutageError, binanceApiCache } from './binance-api-cache';
import { serializeError } from '../../utils/errors';
import { internalServerError } from '../../utils/trpc-errors';

export const mapBinanceErrorToTRPC = (error: unknown): TRPCError => {
  if (error instanceof TRPCError) return error;
  if (error instanceof BinanceIpBannedError) return new TRPCError({ code: 'TOO_MANY_REQUESTS', message: error.message });
  // 503 with a friendly message — frontend can show "exchange unreachable"
  // without the noisy stack the generic 500 would carry.
  if (error instanceof BinanceNetworkOutageError) return new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: error.message });
  return new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: error instanceof Error ? error.message : 'Binance API error',
    cause: error,
  });
};

export const guardBinanceBan = (): void => {
  if (binanceApiCache.isBanned()) {
    const waitSeconds = Math.ceil(binanceApiCache.getBanExpiresIn() / 1000);
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: `IP banned by Binance. Try again in ${waitSeconds} seconds.` });
  }
};

export const errorOfTheExchange = (error: unknown): TRPCError =>
  error instanceof Error ? mapBinanceErrorToTRPC(error) : internalServerError(serializeError(error), error);
