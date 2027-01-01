import { WebsocketClient } from 'binance';
import type { Wallet } from '../../db/schema';
import { getWalletType, silentWsLogger } from '../binance/binance-client';
import { binanceNow } from '../binance/binance-time-sync';
import { withinTimeLimit } from '../binance/bounded-exchange-call';
import { decryptApiKey } from '../account/encryption';

const SPOT_ACCOUNT_CONNECTION = 'mainWSAPI';
const SUBSCRIPTION_LIMIT_MS = 30_000;

export interface SpotAccountChannelListeners {
  onEvent: (event: unknown) => void;
  onReconnected: () => void;
  onRefused: (refusal: ChannelRefusal) => void;
}

export interface ChannelRefusal {
  code?: number;
  message: string;
}

export interface SpotAccountChannel {
  subscribe: () => Promise<void>;
  close: () => void;
}

export const describeChannelRefusal = (error: unknown): ChannelRefusal => {
  if (error instanceof Error) return { message: error.message };
  const { error: refusal } = (error ?? {}) as { error?: { code?: number; msg?: string } };
  return { code: refusal?.code, message: refusal?.msg ?? 'The account channel failed' };
};

export const openSpotAccountChannel = (wallet: Wallet, { onEvent, onReconnected, onRefused }: SpotAccountChannelListeners): SpotAccountChannel => {
  const client = new WebsocketClient(
    {
      api_key: decryptApiKey(wallet.apiKeyEncrypted),
      api_secret: decryptApiKey(wallet.apiSecretEncrypted),
      testnet: getWalletType(wallet) === 'testnet',
      beautify: false,
    },
    silentWsLogger,
  );
  client.setAuthOnConnect(false).setAuthEveryRequest(true);

  let isClosed = false;
  const whileOpen = <Event>(listener: (event: Event) => void) => (event: Event): void => {
    if (isClosed) {
      client.closeAll(true);
      return;
    }
    listener(event);
  };

  client.on('message', whileOpen<unknown>(onEvent));
  client.on('reconnected', whileOpen(onReconnected));
  client.on('exception', whileOpen<unknown>((error) => onRefused(describeChannelRefusal(error))));

  return {
    subscribe: async () => {
      await withinTimeLimit(
        client.sendWSAPIRequest(SPOT_ACCOUNT_CONNECTION, 'userDataStream.subscribe.signature', { timestamp: binanceNow() }),
        SUBSCRIPTION_LIMIT_MS,
      );
    },
    close: () => {
      isClosed = true;
      client.closeAll(true);
    },
  };
};
