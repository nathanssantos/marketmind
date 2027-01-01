type Refetch = () => unknown;

const MIN_REFETCH_INTERVAL_MS = 30_000;

export class KlineResync {
  private lastRefetchAt = 0;
  private lastStreamUpdateAt = Date.now();
  private isWanted = false;

  restart(): void {
    this.lastRefetchAt = 0;
    this.lastStreamUpdateAt = Date.now();
    this.isWanted = false;
  }

  noteStreamUpdate(): void {
    this.lastStreamUpdateAt = Date.now();
  }

  isStreamSilentFor(ms: number): boolean {
    return Date.now() - this.lastStreamUpdateAt > ms;
  }

  wantOnNextCheck(): void {
    this.isWanted = true;
  }

  runWhenWanted(refetch: Refetch): void {
    if (!this.isWanted) return;
    this.isWanted = false;
    this.run(refetch);
  }

  run(refetch: Refetch): void {
    if (Date.now() - this.lastRefetchAt >= MIN_REFETCH_INTERVAL_MS) this.runNow(refetch);
  }

  runNow(refetch: Refetch): void {
    this.lastRefetchAt = Date.now();
    this.lastStreamUpdateAt = this.lastRefetchAt;
    refetch();
  }
}
