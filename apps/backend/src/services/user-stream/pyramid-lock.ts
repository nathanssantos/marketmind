const LOCK_TIMEOUT_MS = 30_000;

interface Waiting {
  resolve: () => void;
  timer: ReturnType<typeof setTimeout>;
}

export class PyramidLock {
  private readonly queues = new Map<string, Waiting[]>();
  private readonly active = new Set<string>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (this.active.has(key)) await this.waitForTurn(key);

    this.active.add(key);
    try {
      return await fn();
    } finally {
      this.active.delete(key);
      this.wakeNext(key);
    }
  }

  clear(): void {
    this.queues.clear();
    this.active.clear();
  }

  private waitForTurn(key: string): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.leaveQueue(key, resolve);
        resolve();
      }, LOCK_TIMEOUT_MS);

      const queue = this.queues.get(key) ?? [];
      queue.push({ resolve, timer });
      this.queues.set(key, queue);
    });
  }

  private leaveQueue(key: string, resolve: () => void): void {
    const queue = this.queues.get(key);
    if (!queue) return;
    const index = queue.findIndex((waiting) => waiting.resolve === resolve);
    if (index !== -1) queue.splice(index, 1);
    if (queue.length === 0) this.queues.delete(key);
  }

  private wakeNext(key: string): void {
    const queue = this.queues.get(key);
    const next = queue?.shift();
    if (!queue || !next) return;
    clearTimeout(next.timer);
    if (queue.length === 0) this.queues.delete(key);
    next.resolve();
  }
}
