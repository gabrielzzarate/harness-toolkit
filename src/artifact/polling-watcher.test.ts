import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PathWatcher } from '../server/path-watcher.js';
import { createPathWatcher } from './polling-watcher.js';
import { setHost } from './shims/host.js';
import { nodeBackedDesktopFs } from './test-host.js';

let home: string;
let watcher: PathWatcher | undefined;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'ht-poll-'));
  await mkdir(join(home, 'skills/one'), { recursive: true });
  await writeFile(join(home, 'skills/one/SKILL.md'), 'v1');
  await mkdir(join(home, 'agents/nested'), { recursive: true });
  setHost({ fs: nodeBackedDesktopFs(), home });
});
afterEach(() => watcher?.close());

const settle = () => new Promise((resolve) => setTimeout(resolve, 120));

function start(onChange: (path: string) => void) {
  watcher = createPathWatcher({ onChange, anchorRoots: [home] }, { intervalMs: 20 });
  watcher.update([{ path: join(home, 'skills'), recursive: true }, { path: join(home, 'agents') }]);
  return watcher;
}

describe('polling watcher', () => {
  it('stays quiet when nothing changes', async () => {
    const onChange = vi.fn();
    start(onChange);
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('notices a new folder deep in a recursive target', async () => {
    const onChange = vi.fn();
    start(onChange);
    await settle();
    await mkdir(join(home, 'skills/two'));
    await writeFile(join(home, 'skills/two/SKILL.md'), 'new');
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it('notices a file edited in place', async () => {
    const onChange = vi.fn();
    start(onChange);
    await settle();
    await writeFile(join(home, 'skills/one/SKILL.md'), 'version two');
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it("ignores changes inside a non-recursive target's subfolders", async () => {
    const onChange = vi.fn();
    start(onChange);
    await settle();
    await writeFile(join(home, 'agents/nested/deep.md'), 'x');
    await settle();
    // The subfolder's own mtime is not checked, only the target's entries.
    expect(onChange).not.toHaveBeenCalled();
  });

  it('notices a missing target appearing', async () => {
    const onChange = vi.fn();
    watcher = createPathWatcher({ onChange, anchorRoots: [home] }, { intervalMs: 20 });
    watcher.update([{ path: join(home, 'commands'), recursive: true }]);
    await settle();
    await mkdir(join(home, 'commands'));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(join(home, 'commands')));
  });

  it('skips polls while the window is hidden', async () => {
    const onChange = vi.fn();
    let visible = true;
    watcher = createPathWatcher({ onChange, anchorRoots: [home] }, { intervalMs: 20, isVisible: () => visible });
    watcher.update([{ path: join(home, 'skills'), recursive: true }]);
    await settle();
    visible = false;
    await settle(); // Let a poll already under way finish.
    await writeFile(join(home, 'skills/one/SKILL.md'), 'hidden edit');
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    visible = true;
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
  });
});
