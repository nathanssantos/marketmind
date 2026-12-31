import type { StreamReconnectedPayload } from '@marketmind/types';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';

export interface WalletHealthState {
  lastMessageAt: number;
  lastReconnectAt: number;
  healthStatus: 'healthy' | 'degraded';
  listenKeyExpired: boolean;
  connectionLostAt: number | null;
}

export interface WalletHealthSnapshot {
  walletId: string;
  healthStatus: WalletHealthState['healthStatus'];
  silenceMs: number;
  lastReconnectAt: number;
}

const HEALTH_CHECK_INTERVAL_MS = 60_000;
const STALE_THRESHOLD_MS = 1_800_000;

export class UserStreamHealth {
  private checkInterval: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly states: Map<string, WalletHealthState>) {}

  startWatchdog(): void {
    this.checkInterval ??= setInterval(() => { this.checkSilence(); }, HEALTH_CHECK_INTERVAL_MS);
  }

  stopWatchdog(): void {
    if (!this.checkInterval) return;
    clearInterval(this.checkInterval);
    this.checkInterval = null;
  }

  track(walletId: string): void {
    this.states.set(walletId, {
      lastMessageAt: Date.now(),
      lastReconnectAt: 0,
      healthStatus: 'healthy',
      listenKeyExpired: false,
      connectionLostAt: null,
    });
  }

  noteMessage(walletId: string): void {
    const state = this.states.get(walletId);
    if (!state) return;
    const wasDegraded = state.healthStatus === 'degraded';
    const silenceMs = Date.now() - state.lastMessageAt;
    state.lastMessageAt = Date.now();
    if (!wasDegraded) return;

    state.healthStatus = 'healthy';
    logger.info({ walletId, silenceMs }, '[FuturesUserStream] User stream recovered on message receipt');
    getWebSocketService()?.emitStreamReconnected(walletId, { source: 'user', reason: 'recovered_message' });
  }

  endSilence(walletId: string): void {
    const state = this.states.get(walletId);
    if (!state) return;
    state.lastMessageAt = Date.now();
    state.healthStatus = 'healthy';
  }

  noteConnectionLoss(walletId: string): void {
    const state = this.states.get(walletId);
    if (!state) return;
    state.healthStatus = 'degraded';
    state.lastReconnectAt = Date.now();
    state.connectionLostAt ??= Date.now();
  }

  endConnectionLoss(walletId: string): StreamReconnectedPayload['down'] {
    const state = this.states.get(walletId);
    const from = state?.connectionLostAt ?? null;
    if (!state || from === null) return undefined;
    state.connectionLostAt = null;
    return { from, to: Date.now() };
  }

  markListenKeyExpired(walletId: string): void {
    const state = this.states.get(walletId);
    if (state) state.listenKeyExpired = true;
  }

  takeReconnectReason(walletId: string): 'listenkey_expired' | 'reconnected' {
    const state = this.states.get(walletId);
    if (!state?.listenKeyExpired) return 'reconnected';
    state.listenKeyExpired = false;
    return 'listenkey_expired';
  }

  snapshot(): WalletHealthSnapshot[] {
    const now = Date.now();
    return Array.from(this.states.entries()).map(([walletId, state]) => ({
      walletId,
      healthStatus: state.healthStatus,
      silenceMs: now - state.lastMessageAt,
      lastReconnectAt: state.lastReconnectAt,
    }));
  }

  private checkSilence(): void {
    const now = Date.now();
    for (const [walletId, state] of this.states) {
      const silenceMs = now - state.lastMessageAt;
      const isSilent = silenceMs > STALE_THRESHOLD_MS;

      if (isSilent && state.healthStatus === 'healthy') {
        state.healthStatus = 'degraded';
        logger.warn(
          { walletId, silenceMs, lastMessageAt: new Date(state.lastMessageAt).toISOString() },
          '[FuturesUserStream] User stream silent — marking degraded (UI only; SDK heartbeat owns reconnect)',
        );
      } else if (!isSilent && state.healthStatus === 'degraded') {
        state.healthStatus = 'healthy';
        logger.info({ walletId }, '[FuturesUserStream] User stream recovered');
      }
    }
  }
}
