import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PineStrategyLoader } from '../PineStrategyLoader';
import { supportsTimeframe } from '../supports-timeframe';

const STRATEGIES_DIR = join(__dirname, '../../../../strategies/builtin');

const SAMPLE_PINE = `// @id test-strategy
// @name Test Strategy
// @version 2.0.0
// @description A test strategy for unit testing
// @author TestAuthor
// @tags trend,test,sample
// @param period SMA period
// @param multiplier ATR multiplier

//@version=5
indicator('Test Strategy', overlay=true)

period = input.int(20, 'Period')
multiplier = input.float(2.5, 'Multiplier')

smaVal = ta.sma(close, period)
plot(0, 'signal', display=display.none)
`;

describe('PineStrategyLoader', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'pine-test-'));
  });

  describe('loadFile', () => {
    it('should load and parse a .pine file', async () => {
      const filePath = join(tempDir, 'test-strategy.pine');
      await writeFile(filePath, SAMPLE_PINE);

      const loader = new PineStrategyLoader([tempDir]);
      const strategy = await loader.loadFile(filePath);

      expect(strategy.metadata.id).toBe('test-strategy');
      expect(strategy.metadata.name).toBe('Test Strategy');
      expect(strategy.metadata.version).toBe('2.0.0');
      expect(strategy.metadata.description).toBe('A test strategy for unit testing');
      expect(strategy.metadata.author).toBe('TestAuthor');
      expect(strategy.metadata.tags).toEqual(['trend', 'test', 'sample']);
      expect(strategy.source).toBe(SAMPLE_PINE);
      expect(strategy.filePath).toBe(filePath);
    });

    it('should extract input defaults from source code', async () => {
      const filePath = join(tempDir, 'test-strategy.pine');
      await writeFile(filePath, SAMPLE_PINE);

      const loader = new PineStrategyLoader([tempDir]);
      const strategy = await loader.loadFile(filePath);

      expect(strategy.metadata.parameters['period']).toBeDefined();
      expect(strategy.metadata.parameters['period']!.default).toBe(20);
      expect(strategy.metadata.parameters['period']!.description).toBe('SMA period');

      expect(strategy.metadata.parameters['multiplier']).toBeDefined();
      expect(strategy.metadata.parameters['multiplier']!.default).toBe(2.5);
    });

    it('should use filename as id when @id is missing', async () => {
      const source = `//@version=5
indicator('No ID', overlay=true)
plot(0, 'signal')
`;
      const filePath = join(tempDir, 'my-strategy.pine');
      await writeFile(filePath, source);

      const loader = new PineStrategyLoader([tempDir]);
      const strategy = await loader.loadFile(filePath);

      expect(strategy.metadata.id).toBe('my-strategy');
    });
  });

  describe('loadFromString', () => {
    it('should parse Pine source from string', () => {
      const loader = new PineStrategyLoader([]);
      const strategy = loader.loadFromString(SAMPLE_PINE);

      expect(strategy.metadata.id).toBe('test-strategy');
      expect(strategy.metadata.name).toBe('Test Strategy');
      expect(strategy.filePath).toBe('inline');
    });

    it('should override id when provided', () => {
      const loader = new PineStrategyLoader([]);
      const strategy = loader.loadFromString(SAMPLE_PINE, 'custom-id');

      expect(strategy.metadata.id).toBe('custom-id');
    });
  });

  describe('loadAll', () => {
    it('should load all .pine files from directory', async () => {
      await writeFile(join(tempDir, 'a.pine'), SAMPLE_PINE);
      await writeFile(
        join(tempDir, 'b.pine'),
        SAMPLE_PINE.replace('test-strategy', 'b-strategy')
      );
      await writeFile(join(tempDir, 'not-pine.json'), '{}');

      const loader = new PineStrategyLoader([tempDir]);
      const strategies = await loader.loadAll();

      expect(strategies.length).toBe(2);
      expect(strategies.map((s) => s.filePath).every((p) => p.endsWith('.pine'))).toBe(
        true
      );
    });

    it('should load from multiple directories', async () => {
      const tempDir2 = await mkdtemp(join(tmpdir(), 'pine-test2-'));
      await writeFile(join(tempDir, 'a.pine'), SAMPLE_PINE);
      await writeFile(join(tempDir2, 'b.pine'), SAMPLE_PINE);

      const loader = new PineStrategyLoader([tempDir, tempDir2]);
      const strategies = await loader.loadAll();

      expect(strategies.length).toBe(2);
      await rm(tempDir2, { recursive: true });
    });
  });

  describe('loadAllCached', () => {
    it('should return cached results on second call', async () => {
      await writeFile(join(tempDir, 'a.pine'), SAMPLE_PINE);

      const loader = new PineStrategyLoader([tempDir]);
      const first = await loader.loadAllCached();
      const second = await loader.loadAllCached();

      expect(first.length).toBe(1);
      expect(second.length).toBe(1);
      expect(first[0]!.metadata.id).toBe(second[0]!.metadata.id);
    });
  });

  describe('getById', () => {
    it('should return cached strategy by id', async () => {
      await writeFile(join(tempDir, 'test.pine'), SAMPLE_PINE);

      const loader = new PineStrategyLoader([tempDir]);
      await loader.loadAllCached();

      const found = loader.getById('test-strategy');
      expect(found).toBeDefined();
      expect(found!.metadata.name).toBe('Test Strategy');

      const notFound = loader.getById('nonexistent');
      expect(notFound).toBeUndefined();
    });
  });

  describe('builtin strategies', () => {
    it('should load real .pine strategy files from strategies/builtin/', async () => {
      const loader = new PineStrategyLoader([STRATEGIES_DIR]);
      const strategies = await loader.loadAll();

      const pineStrategies = strategies.filter(
        (s) => s.filePath.endsWith('.pine')
      );
      expect(pineStrategies.length).toBeGreaterThanOrEqual(3);

      const ids = pineStrategies.map((s) => s.metadata.id);
      expect(ids).toContain('ema-crossover');
      expect(ids).toContain('breakout-retest');
      expect(ids).toContain('hull-ma-trend');
    });

    it('should extract correct metadata from ema-crossover.pine', async () => {
      const loader = new PineStrategyLoader([STRATEGIES_DIR]);
      const strategy = await loader.loadFile(
        join(STRATEGIES_DIR, 'ema-crossover.pine')
      );

      expect(strategy.metadata.id).toBe('ema-crossover');
      expect(strategy.metadata.name).toBe('EMA Crossover');
      expect(strategy.metadata.author).toBe('MarketMind');
      expect(strategy.metadata.tags).toContain('trend-following');
      expect(strategy.metadata.tags).toContain('crossover');
      expect(strategy.metadata.parameters['fastPeriod']!.default).toBe(9);
      expect(strategy.metadata.parameters['slowPeriod']!.default).toBe(21);
      expect(strategy.metadata.parameters['atrMultiplier']!.default).toBe(1.5);
    });

    it('declares the EMA periods of the momentum strategies as parameters', async () => {
      const loader = new PineStrategyLoader([STRATEGIES_DIR]);
      const sevenDay = await loader.loadFile(join(STRATEGIES_DIR, '7day-momentum-crypto.pine'));
      const breakout = await loader.loadFile(join(STRATEGIES_DIR, 'momentum-breakout-2025.pine'));

      expect(sevenDay.metadata.parameters['emaFastPeriod']!.default).toBe(8);
      expect(sevenDay.metadata.parameters['emaSlowPeriod']!.default).toBe(21);
      expect(breakout.metadata.parameters['emaFastPeriod']!.default).toBe(9);
      expect(breakout.metadata.parameters['emaSlowPeriod']!.default).toBe(21);
      expect(breakout.metadata.parameters['emaTrendPeriod']!.default).toBe(50);
    });

    it('restricts every builtin strategy to the daily timeframe', async () => {
      const loader = new PineStrategyLoader([STRATEGIES_DIR]);
      const strategies = await loader.loadAll();

      for (const strategy of strategies) expect(strategy.metadata.timeframes, strategy.metadata.id).toEqual(['1d']);
    });
  });

  describe('@timeframes metadata parsing', () => {
    const loadWithHeader = (header: string) =>
      new PineStrategyLoader([]).loadFromString(`// @id restricted\n${header}\n//@version=5\nindicator('Test')\nplot(close, 'p')\n`);

    it('leaves a strategy without the header unrestricted', () => {
      const strategy = loadWithHeader('// @name Any timeframe');

      expect(strategy.metadata.timeframes).toEqual([]);
      expect(supportsTimeframe(strategy, '15m')).toBe(true);
      expect(supportsTimeframe(strategy, '1d')).toBe(true);
    });

    it('supports only the timeframes in the header', () => {
      const strategy = loadWithHeader('// @timeframes 4h, 1d');

      expect(strategy.metadata.timeframes).toEqual(['4h', '1d']);
      expect(supportsTimeframe(strategy, '4h')).toBe(true);
      expect(supportsTimeframe(strategy, '1d')).toBe(true);
      expect(supportsTimeframe(strategy, '1h')).toBe(false);
    });

    it('keeps the restriction apart from the higher timeframes the strategy reads', () => {
      const strategy = loadWithHeader('// @timeframes 1d');

      expect(strategy.metadata.requiresTimeframes).toEqual([]);
    });
  });

  describe('@requires-tf metadata parsing', () => {
    it('defaults to empty array when strategy declares no HTF dependencies', () => {
      const loader = new PineStrategyLoader([]);
      const strategy = loader.loadFromString(`
// @id single-tf
// @name Single TF
//@version=5
indicator('Test')
plot(close, 'p')
`);
      expect(strategy.metadata.requiresTimeframes).toEqual([]);
    });

    it('parses single TF from @requires-tf header', () => {
      const loader = new PineStrategyLoader([]);
      const strategy = loader.loadFromString(`
// @id htf-single
// @requires-tf 4h
//@version=5
indicator('Test')
v = request.security(syminfo.tickerid, '4h', close)
plot(v, 'p')
`);
      expect(strategy.metadata.requiresTimeframes).toEqual(['4h']);
    });

    it('parses comma-separated TFs from @requires-tf header', () => {
      const loader = new PineStrategyLoader([]);
      const strategy = loader.loadFromString(`
// @id htf-multi
// @requires-tf 4h, 1d, 1w
//@version=5
indicator('Test')
plot(close, 'p')
`);
      expect(strategy.metadata.requiresTimeframes).toEqual(['4h', '1d', '1w']);
    });

    it('accepts the camelCase alias @requiresTf for tooling that strips hyphens', () => {
      const loader = new PineStrategyLoader([]);
      const strategy = loader.loadFromString(`
// @id alias
// @requiresTf 4h, 1d
//@version=5
indicator('Test')
plot(close, 'p')
`);
      expect(strategy.metadata.requiresTimeframes).toEqual(['4h', '1d']);
    });

    it('warns via stderr when strategy uses request.security for a TF NOT declared', () => {
      const loader = new PineStrategyLoader([]);
      const stderrWrite = process.stderr.write;
      const captured: string[] = [];
      process.stderr.write = ((chunk: string) => {
        captured.push(String(chunk));
        return true;
      }) as typeof process.stderr.write;
      try {
        loader.loadFromString(`
// @id undeclared
// @requires-tf 4h
//@version=5
indicator('Test')
v1 = request.security(syminfo.tickerid, '4h', close)
v2 = request.security(syminfo.tickerid, '1d', close)
plot(v1 + v2, 'p')
`);
      } finally {
        process.stderr.write = stderrWrite;
      }
      const allOutput = captured.join('');
      expect(allOutput).toMatch(/request\.security\('1d'/);
      expect(allOutput).toMatch(/does NOT declare/);
    });

    it('does NOT warn when every request.security call matches the declared set', () => {
      const loader = new PineStrategyLoader([]);
      const stderrWrite = process.stderr.write;
      const captured: string[] = [];
      process.stderr.write = ((chunk: string) => {
        captured.push(String(chunk));
        return true;
      }) as typeof process.stderr.write;
      try {
        loader.loadFromString(`
// @id matched
// @requires-tf 4h, 1d
//@version=5
indicator('Test')
v1 = request.security(syminfo.tickerid, '4h', close)
v2 = request.security(syminfo.tickerid, '1d', close)
plot(v1 + v2, 'p')
`);
      } finally {
        process.stderr.write = stderrWrite;
      }
      expect(captured.join('')).not.toMatch(/does NOT declare/);
    });
  });
});
