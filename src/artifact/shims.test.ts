import { mkdtemp, mkdir, writeFile as nodeWriteFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from './shims/crypto.js';
import { readdir, readFile, rename, stat, unlink, writeFile } from './shims/fs-promises.js';
import { setHost } from './shims/host.js';
import { homedir } from './shims/os.js';
import { nodeBackedDesktopFs } from './test-host.js';

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'ht-shims-'));
  setHost({ fs: nodeBackedDesktopFs(), home });
});

describe('fs/promises shim', () => {
  it('reads and writes UTF-8 text', async () => {
    await writeFile(join(home, 'a.md'), 'héllo', 'utf8');
    expect(await readFile(join(home, 'a.md'), 'utf8')).toBe('héllo');
    expect(await readFile(join(home, 'a.md'), { encoding: 'utf8' })).toBe('héllo');
  });

  it("gives errors Node's code", async () => {
    await expect(readFile(join(home, 'missing'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('lists names, or entries with methods', async () => {
    await mkdir(join(home, 'dir'));
    await nodeWriteFile(join(home, 'file.md'), '');
    expect((await readdir(home)).sort()).toEqual(['dir', 'file.md']);
    const entries = await readdir(home, { withFileTypes: true });
    const dir = entries.find((entry) => typeof entry !== 'string' && entry.name === 'dir');
    expect(typeof dir !== 'string' && dir?.isDirectory()).toBe(true);
  });

  it('stats with methods', async () => {
    await nodeWriteFile(join(home, 'f'), 'abc');
    const s = await stat(join(home, 'f'));
    expect(s.isFile()).toBe(true);
    expect(s.isDirectory()).toBe(false);
    expect(s.size).toBe(3);
  });

  it('renames and unlinks', async () => {
    await writeFile(join(home, 'tmp'), 'x');
    await rename(join(home, 'tmp'), join(home, 'final'));
    expect(await readFile(join(home, 'final'), 'utf8')).toBe('x');
    await unlink(join(home, 'final'));
    await expect(stat(join(home, 'final'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('os and crypto shims', () => {
  it('returns the home folder set at startup', () => {
    expect(homedir()).toBe(home);
  });

  it('hashes deterministically and tells inputs apart', () => {
    const hash = (text: string) => createHash('sha1').update(text).update('\0').digest('hex');
    expect(hash('a')).toBe(hash('a'));
    expect(hash('a')).not.toBe(hash('b'));
    expect(hash('a')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('makes random hex', () => {
    expect(randomBytes(4).toString('hex')).toMatch(/^[0-9a-f]{8}$/);
  });
});
