import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogScan } from '../core/catalog/scanner.js';
import type { CatalogItem } from '../core/catalog/types.js';
import { catalogFingerprint, createCatalogCache } from './catalog-cache.js';

function item(name: string): CatalogItem {
  return {
    id: `skill:user/${name}`,
    type: 'skill',
    scope: 'user',
    displayName: name,
    invocationName: name,
    description: '',
    frontmatter: {},
    body: '',
    sourcePath: `/x/${name}/SKILL.md`,
    warnings: [],
  };
}

/** A scan whose result is whatever `names` holds when it runs. */
function fakeScan(names: string[]) {
  const scan = vi.fn(async (): Promise<CatalogScan> => ({ items: names.map(item), warnings: [] }));
  return scan;
}

describe('createCatalogCache', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('scans once on first use and serves the cached snapshot after that', async () => {
    const scan = fakeScan(['a']);
    const cache = createCatalogCache({ scan });
    const first = await cache.current();
    const second = await cache.current();
    expect(scan).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(first.items.map((i) => i.displayName)).toEqual(['a']);
  });

  it('coalesces a burst of scheduled rescans into one, after the quiet period', async () => {
    const names = ['a'];
    const scan = fakeScan(names);
    const onChange = vi.fn();
    const cache = createCatalogCache({ scan, onChange, debounceMs: 300 });
    await cache.current();

    names.push('b');
    for (let i = 0; i < 5; i++) {
      cache.schedule();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(scan).toHaveBeenCalledTimes(1); // Still inside the burst.
    await vi.advanceTimersByTimeAsync(300);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0].items.map((i: CatalogItem) => i.displayName)).toEqual(['a', 'b']);
  });

  it('still rescans during a steady stream of changes, every maxWaitMs', async () => {
    const scan = fakeScan(['a']);
    const cache = createCatalogCache({ scan, debounceMs: 300, maxWaitMs: 1_000 });
    await cache.current();
    for (let i = 0; i < 12; i++) {
      cache.schedule();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it("doesn't announce a rescan that changed nothing, and keeps its timestamp", async () => {
    const scan = fakeScan(['a']);
    const onChange = vi.fn();
    const cache = createCatalogCache({ scan, onChange });
    const before = await cache.current();
    await vi.advanceTimersByTimeAsync(5_000);
    const after = await cache.refresh();
    expect(scan).toHaveBeenCalledTimes(2);
    expect(onChange).not.toHaveBeenCalled();
    expect(after.scannedAt).toBe(before.scannedAt);
  });

  it('runs one follow-up scan for refreshes requested while a scan is running', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const scan = vi.fn(async (): Promise<CatalogScan> => {
      if (scan.mock.calls.length === 1) await gate;
      return { items: [item(`n${scan.mock.calls.length}`)], warnings: [] };
    });
    const cache = createCatalogCache({ scan });
    const first = cache.refresh();
    const second = cache.refresh();
    const third = cache.refresh();
    release();
    await first;
    expect(await second).toBe(await third);
    expect(scan).toHaveBeenCalledTimes(2);
    expect((await third).items[0]!.displayName).toBe('n2');
  });
});

describe('catalogFingerprint', () => {
  it('ignores warning order but not item content', () => {
    const base = { items: [item('a')], warnings: ['x', 'y'] };
    expect(catalogFingerprint({ ...base, warnings: ['y', 'x'] })).toBe(catalogFingerprint(base));
    const edited = { ...base, items: [{ ...item('a'), body: 'changed' }] };
    expect(catalogFingerprint(edited)).not.toBe(catalogFingerprint(base));
  });
});
