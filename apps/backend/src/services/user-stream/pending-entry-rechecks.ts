const FIRST_RECHECK_MS = 5_000;
const SECOND_RECHECK_MS = 15_000;
const LAST_RECHECK_MS = 60_000;
const DELAYS_MS = [FIRST_RECHECK_MS, SECOND_RECHECK_MS, LAST_RECHECK_MS] as const;

export interface PendingEntryRecheck {
  attempt: number;
  entryIds: ReadonlySet<string>;
}

interface ScheduledRecheck {
  walletId: string;
  symbol: string;
  entryIds: ReadonlySet<string>;
  previous: PendingEntryRecheck | undefined;
  run: (recheck: PendingEntryRecheck) => Promise<void>;
}

export class PendingEntryRechecks {
  private readonly waiting = new Set<string>();

  schedule({ walletId, symbol, entryIds, previous, run }: ScheduledRecheck): void {
    const attempt = (previous?.attempt ?? 0) + 1;
    const delay = DELAYS_MS[attempt - 1];
    const key = `${walletId}:${symbol}`;
    if (delay === undefined || this.waiting.has(key)) return;

    this.waiting.add(key);
    setTimeout(() => {
      this.waiting.delete(key);
      void run({ attempt, entryIds });
    }, delay).unref();
  }
}
