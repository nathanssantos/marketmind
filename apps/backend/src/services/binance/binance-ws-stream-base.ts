import { WebsocketClient } from 'binance';
import { serializeError } from '../../utils/errors';
import { silentWsLogger } from './binance-client';
import { listenToUntypedEvent } from './stream-message';
import { logger } from '../../logging/logger';

const RECONNECT_DEDUPE_MS = 2000;
const RECONNECT_DELAY_MS = 5_000;

export abstract class BinanceWebSocketStreamBase {
  protected client: WebsocketClient | null = null;
  private isReconnecting = false;

  protected abstract readonly label: string;
  protected readonly reconnectTimeoutMs: number = RECONNECT_DELAY_MS;

  protected abstract handleMessage(data: unknown): void;
  protected abstract onReconnected(): void;

  protected onStart?(client: WebsocketClient): void;
  protected onStop?(): void;

  start(): void {
    if (this.client) return;

    this.client = new WebsocketClient(
      { beautify: true, reconnectTimeout: this.reconnectTimeoutMs },
      silentWsLogger,
    );

    this.client.on('message', (data) => this.handleMessage(data));

    listenToUntypedEvent(this.client, 'error', (error) => {
      logger.error({ error: serializeError(error) }, `${this.label} WebSocket error`);
    });

    this.client.on('reconnected', () => {
      if (this.isReconnecting) return;
      this.isReconnecting = true;
      try {
        this.onReconnected();
      } catch (error) {
        logger.error({ error: serializeError(error) }, `${this.label} resubscribe failed`);
      }
      setTimeout(() => { this.isReconnecting = false; }, RECONNECT_DEDUPE_MS);
    });

    this.onStart?.(this.client);
    logger.trace(`${this.label} stream service started`);
  }

  stop(): void {
    if (!this.client) return;
    this.onStop?.();
    this.client.closeAll(true);
    this.client = null;
    logger.info(`${this.label} stream service stopped`);
  }
}
