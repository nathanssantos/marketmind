import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pineOf = (id: string, name = 'My Strategy'): string => `// @id ${id}
// @name ${name}
// @tags trend, breakout,
// @unknown ignored
//@version=5
strategy("x")
// @name Not the header anymore
`;

type Strategies = typeof import('../strategies.js');

describe('strategy files', () => {
  let root: string;
  let strategies: Strategies;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'mm-strategies-'));
    vi.stubEnv('MM_MCP_STRATEGY_BUILTIN_DIR', root);
    vi.stubEnv('MM_MCP_STRATEGY_USER_DIR', path.join(root, 'user'));
    vi.resetModules();
    strategies = await import('../strategies.js');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true });
  });

  it('reads the header only down to the first line of code', () => {
    expect(strategies.parseHeader(pineOf('mine'))).toEqual({ id: 'mine', name: 'My Strategy', tags: ['trend', 'breakout'] });
  });

  it('lists builtin and user strategies by id, and works without a user folder', async () => {
    await writeFile(path.join(root, 'zeta.pine'), pineOf('zeta'));
    expect(await strategies.listStrategies()).toMatchObject([{ id: 'zeta', source: 'builtin' }]);

    await strategies.createUserStrategy({ id: 'alpha', pine: pineOf('alpha'), overwrite: false });
    expect(await strategies.listStrategies()).toMatchObject([
      { id: 'alpha', source: 'user' },
      { id: 'zeta', source: 'builtin' },
    ]);
  });

  it('replaces an existing strategy only with overwrite', async () => {
    await strategies.createUserStrategy({ id: 'mine', pine: pineOf('mine'), overwrite: false });
    const changed = { id: 'mine', pine: pineOf('mine', 'Changed') };

    await expect(strategies.createUserStrategy({ ...changed, overwrite: false })).rejects.toThrow('already exists');
    await strategies.createUserStrategy({ ...changed, overwrite: true });
    expect((await strategies.exportStrategy('mine')).pine).toBe(changed.pine);
  });

  it.each(['../secrets', 'Upper', 'a/b'])('refuses the id %s, which could leave the folder', async (id) => {
    await expect(strategies.exportStrategy(id)).rejects.toThrow('invalid id');
  });

  it.each([
    ['strategy("x")', 'missing `// @id`'],
    [pineOf('other'), 'does not match'],
    ['// @id mine\n//@version=5', 'missing `// @name`'],
    ['// @id mine\n// @name Mine', 'directive'],
  ])('explains what is wrong with a header', (pine, problem) => {
    expect(strategies.headerProblem(pine, 'mine')).toContain(problem);
  });
});
