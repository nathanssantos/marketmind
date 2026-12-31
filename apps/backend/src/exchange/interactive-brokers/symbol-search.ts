import { SecType } from '@stoqey/ib';
import type { ContractDescription } from '@stoqey/ib';
import type { IBConnectionManager} from './connection-manager';
import { getDefaultConnectionManager } from './connection-manager';
import type { IBSymbolSearchResult } from './types';
import { logger, serializeError } from '../../logging/logger';

interface SymbolSearchOptions {
  secType?: SecType;
  maxResults?: number;
  includeDerivatives?: boolean;
}

const DEFAULT_OPTIONS: Required<SymbolSearchOptions> = {
  secType: SecType.STK,
  maxResults: 20,
  includeDerivatives: false,
};

class IBSymbolSearch {
  private connectionManager: IBConnectionManager;
  private cache = new Map<string, { results: IBSymbolSearchResult[]; timestamp: number }>();
  private readonly cacheTtlMs = 300_000;

  constructor(connectionManager?: IBConnectionManager) {
    this.connectionManager = connectionManager ?? getDefaultConnectionManager();
  }

  async searchSymbols(
    pattern: string,
    options: SymbolSearchOptions = {}
  ): Promise<IBSymbolSearchResult[]> {
    const opts = { ...DEFAULT_OPTIONS, ...options };
    const normalizedPattern = pattern.toUpperCase().trim();

    if (normalizedPattern.length < 1) {
      return [];
    }

    const cacheKey = `${normalizedPattern}:${opts.secType}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < this.cacheTtlMs) {
      return cached.results.slice(0, opts.maxResults);
    }

    if (!this.connectionManager.isConnected) {
      await this.connectionManager.connect();
    }

    try {
      const descriptions = await this.connectionManager.client.getMatchingSymbols(normalizedPattern);
      const results = this.mapToSearchResults(descriptions, opts);

      this.cache.set(cacheKey, { results, timestamp: Date.now() });

      return results.slice(0, opts.maxResults);
    } catch (error) {
      logger.error({ error: serializeError(error) }, `[IBSymbolSearch] Error searching for "${pattern}"`);
      return [];
    }
  }

  private mapToSearchResults(
    descriptions: ContractDescription[],
    options: Required<SymbolSearchOptions>
  ): IBSymbolSearchResult[] {
    const results: IBSymbolSearchResult[] = [];

    for (const desc of descriptions) {
      const contract = desc.contract;
      if (!contract) continue;

      if (contract.secType !== options.secType) continue;

      const result: IBSymbolSearchResult = {
        conId: contract.conId ?? 0,
        symbol: contract.symbol ?? '',
        secType: contract.secType,
        primaryExchange: contract.primaryExch ?? contract.exchange ?? '',
        currency: contract.currency ?? 'USD',
        description: contract.description,
      };

      if (options.includeDerivatives && desc.derivativeSecTypes) {
        result.derivativeSecTypes = desc.derivativeSecTypes.map(String);
      }

      results.push(result);
    }

    return results.sort((a, b) => {
      if (a.symbol.length !== b.symbol.length) {
        return a.symbol.length - b.symbol.length;
      }
      return a.symbol.localeCompare(b.symbol);
    });
  }

  async searchStocks(pattern: string, maxResults = 20): Promise<IBSymbolSearchResult[]> {
    return this.searchSymbols(pattern, {
      secType: SecType.STK,
      maxResults,
      includeDerivatives: false,
    });
  }

}

export const symbolSearch = new IBSymbolSearch();
