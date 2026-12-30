interface Kept<T> {
  data: T;
  expiresAt: number;
}

interface SharedRead<T> {
  key: string;
  period: number;
  read: () => Promise<T>;
  expiresAt: (data: T) => number;
}

export class SharedReadCache<T> {
  private kept = new Map<string, Kept<T>>();
  private reading = new Map<string, Promise<T>>();

  get({ key, period, read, expiresAt }: SharedRead<T>): Promise<T> {
    const kept = this.kept.get(key);
    if (kept && Date.now() < kept.expiresAt) return Promise.resolve(kept.data);

    const readingKey = `${key}@${period}`;
    const sharedReading = this.reading.get(readingKey);
    if (sharedReading) return sharedReading;

    const reading = this.readAndKeep({ key, readingKey, read, expiresAt });
    this.reading.set(readingKey, reading);
    return reading;
  }

  clear(): void {
    this.kept.clear();
    this.reading = new Map();
  }

  private async readAndKeep({ key, readingKey, read, expiresAt }: Omit<SharedRead<T>, 'period'> & { readingKey: string }): Promise<T> {
    const readingWhenStarted = this.reading;
    try {
      const data = await read();
      if (this.reading === readingWhenStarted) this.keep(key, { data, expiresAt: expiresAt(data) });
      return data;
    } finally {
      readingWhenStarted.delete(readingKey);
    }
  }

  private keep(key: string, read: Kept<T>): void {
    const kept = this.kept.get(key);
    if (kept && kept.expiresAt > read.expiresAt) return;
    this.kept.set(key, read);
  }
}
