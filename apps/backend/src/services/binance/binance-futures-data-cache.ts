const MAX_CACHE_SIZE = 200;
const KEPT_FOR_MS = 60_000;

export class DataCache {
  private cache = new Map<string, { data: unknown; timestamp: number }>();

  getFromCache(key: string): unknown {
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.timestamp < KEPT_FOR_MS) {
      return cached.data;
    }
    return null;
  }

  setCache(key: string, data: unknown): void {
    if (this.cache.size >= MAX_CACHE_SIZE) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }
    this.cache.set(key, { data, timestamp: Date.now() });
  }

  clearCache(): void {
    this.cache.clear();
  }
}
