import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parseMetadata, PINE_EXTENSION } from './strategy-metadata';
import type { PineStrategy } from './types';

const byCodeUnits = (left: string, right: string): number => Number(left > right) - Number(left < right);

const isMissingDirectory = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

export class PineStrategyLoader {
  private cache = new Map<string, PineStrategy>();
  private dirMtimeCache = new Map<string, number>();

  constructor(
    private readonly directories: string[],
    private readonly codedStrategies: readonly PineStrategy[] = [],
  ) {}

  async loadAll(): Promise<PineStrategy[]> {
    const strategies: PineStrategy[] = [...this.codedStrategies];

    for (const dir of this.directories) {
      const files = await this.findPineFiles(dir);
      for (const filePath of files) {
        strategies.push(await this.loadFile(filePath));
      }
    }

    return strategies;
  }

  async loadAllCached(): Promise<PineStrategy[]> {
    let needsReload = false;

    for (const dir of this.directories) {
      const dirStat = await stat(dir).catch(() => null);
      if (!dirStat) continue;

      const mtime = dirStat.mtimeMs;
      if (this.dirMtimeCache.get(dir) !== mtime) {
        this.dirMtimeCache.set(dir, mtime);
        needsReload = true;
      }
    }

    if (!needsReload && this.cache.size > 0) {
      return Array.from(this.cache.values());
    }

    const strategies = await this.loadAll();
    this.cache.clear();
    for (const s of strategies) {
      this.cache.set(s.metadata.id, s);
    }

    return strategies;
  }

  async loadFile(filePath: string): Promise<PineStrategy> {
    const source = await readFile(filePath, 'utf-8');
    const metadata = parseMetadata(source, filePath);

    return { metadata, source, filePath };
  }

  loadFromString(source: string, id?: string): PineStrategy {
    const metadata = parseMetadata(source, id ?? 'inline');

    return {
      metadata: { ...metadata, id: id ?? metadata.id },
      source,
      filePath: 'inline',
    };
  }

  private async findPineFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
      if (isMissingDirectory(error)) return [];
      throw error;
    });
    return entries
      .filter((e) => e.isFile() && e.name.endsWith(PINE_EXTENSION))
      .map((e) => join(directory, e.name))
      .sort(byCodeUnits);
  }
}
