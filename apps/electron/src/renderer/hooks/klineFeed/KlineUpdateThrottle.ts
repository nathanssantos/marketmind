import type { Kline } from '@marketmind/types';
import { MIN_UPDATE_INTERVAL_MS } from '../../constants/defaults';

export class KlineUpdateThrottle {
  private pending: Kline | null = null;
  private frameId: number | null = null;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private lastDeliveryAt = 0;

  constructor(private readonly deliver: (kline: Kline) => void) {}

  hasPending(): boolean {
    return this.pending !== null;
  }

  push(kline: Kline, isFinal: boolean): void {
    this.pending = kline;
    const isTooSoon = !isFinal && Date.now() - this.lastDeliveryAt < MIN_UPDATE_INTERVAL_MS;
    if (isTooSoon) {
      this.timerId ??= setTimeout(() => {
        this.timerId = null;
        this.deliverOnNextFrame();
      }, MIN_UPDATE_INTERVAL_MS);
      return;
    }
    this.clearTimer();
    this.deliverOnNextFrame();
  }

  deliverNow(kline: Kline): void {
    this.lastDeliveryAt = Date.now();
    this.deliver(kline);
  }

  cancel(): void {
    this.pending = null;
    this.clearTimer();
    this.clearFrame();
  }

  restart(): void {
    this.cancel();
    this.lastDeliveryAt = 0;
  }

  private deliverOnNextFrame(): void {
    this.clearFrame();
    this.frameId = requestAnimationFrame(() => {
      this.frameId = null;
      const kline = this.pending;
      this.pending = null;
      if (kline) this.deliverNow(kline);
    });
  }

  private clearTimer(): void {
    if (this.timerId !== null) clearTimeout(this.timerId);
    this.timerId = null;
  }

  private clearFrame(): void {
    if (this.frameId !== null) cancelAnimationFrame(this.frameId);
    this.frameId = null;
  }
}
