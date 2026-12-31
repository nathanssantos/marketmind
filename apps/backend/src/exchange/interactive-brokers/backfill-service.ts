import { IB_RATE_LIMITS } from './constants';
import { logger } from '../../services/logger';

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export class RollingWindowRateLimiter {
  private timestamps: number[] = [];
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  async acquire(): Promise<void> {
    const now = Date.now();

    this.timestamps = this.timestamps.filter((t) => now - t < this.windowMs);

    if (this.timestamps.length >= this.limit) {
      const oldestTimestamp = this.timestamps[0] ?? now;
      const waitTime = this.windowMs - (now - oldestTimestamp) + 100;

      if (waitTime > 0) {
        await sleep(waitTime);
        return this.acquire();
      }
    }

    this.timestamps.push(Date.now());
  }

  get availableSlots(): number {
    const now = Date.now();
    const activeRequests = this.timestamps.filter((t) => now - t < this.windowMs).length;
    return Math.max(0, this.limit - activeRequests);
  }

  get nextAvailableIn(): number {
    if (this.availableSlots > 0) return 0;
    const now = Date.now();
    const oldestTimestamp = this.timestamps[0] ?? now;
    return Math.max(0, this.windowMs - (now - oldestTimestamp));
  }
}

export class PerContractRateLimiter {
  private contractTimestamps = new Map<string, number[]>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit = 5, windowMs = 2000) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  async acquire(contractKey: string): Promise<void> {
    const now = Date.now();
    let timestamps = this.contractTimestamps.get(contractKey) ?? [];

    timestamps = timestamps.filter((t) => now - t < this.windowMs);

    if (timestamps.length >= this.limit) {
      const oldestTimestamp = timestamps[0] ?? now;
      const waitTime = this.windowMs - (now - oldestTimestamp) + 50;
      await sleep(waitTime);
      return this.acquire(contractKey);
    }

    timestamps.push(now);
    this.contractTimestamps.set(contractKey, timestamps);
  }
}

export class PacingViolationHandler {
  private violations: number[] = [];
  private readonly maxViolations = 3;
  private readonly backoffMultiplier = 2;

  async handleViolation(): Promise<void> {
    this.violations.push(Date.now());

    this.violations = this.violations.filter((t) => Date.now() - t < 30 * 60 * 1000);

    if (this.violations.length >= this.maxViolations) {
      const backoffTime =
        60_000 * Math.pow(this.backoffMultiplier, this.violations.length - this.maxViolations);
      logger.warn(`[IBBackfillService] Multiple pacing violations! Backing off for ${backoffTime / 1000}s`);
      await sleep(backoffTime);
      return;
    }

    logger.warn('[IBBackfillService] Pacing violation - waiting 15 seconds...');
    await sleep(IB_RATE_LIMITS.PACING_VIOLATION_DELAY_MS);
  }

  shouldReduceRate(): boolean {
    const recentViolations = this.violations.filter((t) => Date.now() - t < 10 * 60 * 1000);
    return recentViolations.length >= 2;
  }
}



