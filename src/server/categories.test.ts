import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CategoriesResponse, CategoryUpdateResponse } from '../core/categories/categories.js';
import type { CatalogItem, CatalogResponse } from '../core/catalog/types.js';
import { createApp } from './app.js';

let tmp: string;
let app: ReturnType<typeof createApp>;

async function skill(name: string, frontmatter: string) {
  await mkdir(join(tmp, 'claude', 'skills', name), { recursive: true });
  await writeFile(join(tmp, 'claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\n${frontmatter}\n---\nBody\n`);
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-categories-'));
  await skill('grill-me', 'description: Interview the user about a plan or design.');
  await skill('notes', 'description: Keeps notes.\ncategory: Research');
  await skill('odd', 'description: Something.\ncategory: Misc');
  app = createApp({ claudeDir: join(tmp, 'claude'), statePath: join(tmp, 'state.json') });
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const enc = encodeURIComponent;

async function catalogItem(id: string): Promise<CatalogItem | undefined> {
  const body = (await (await app.request('/api/catalog')).json()) as CatalogResponse;
  return body.items.find((item) => item.id === id);
}

describe('category API', () => {
  it('lists the categories in display order', async () => {
    const body = (await (await app.request('/api/categories')).json()) as CategoriesResponse;
    expect(body.categories[0]).toEqual({ id: 'planning', label: 'Planning' });
    expect(body.categories.at(-1)).toEqual({ id: 'other', label: 'Other' });
  });

  it('serves every catalog item with a category and its source', async () => {
    expect(await catalogItem('skill:user/grill-me')).toMatchObject({ category: 'planning', categorySource: 'auto' });
    expect(await catalogItem('skill:user/notes')).toMatchObject({ category: 'research', categorySource: 'frontmatter' });
    const odd = await catalogItem('skill:user/odd');
    expect(odd).toMatchObject({ category: 'other', categorySource: 'auto' });
    expect(odd!.warnings.join()).toContain('Unknown category "Misc"');
  });

  it('overrides a category, live, and resets it', async () => {
    const id = 'skill:user/grill-me';
    await catalogItem(id); // warm the cache, so the change must refresh it

    const put = await app.request(`/api/categories/${enc(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'research' }),
    });
    expect(put.status).toBe(200);
    expect(((await put.json()) as CategoryUpdateResponse).item).toMatchObject({ category: 'research', categorySource: 'override' });
    expect(await catalogItem(id)).toMatchObject({ category: 'research', categorySource: 'override' });
    expect(JSON.parse(await readFile(join(tmp, 'state.json'), 'utf8')).categoryOverrides).toEqual({ [id]: 'research' });

    const del = await app.request(`/api/categories/${enc(id)}`, { method: 'DELETE' });
    expect(((await del.json()) as CategoryUpdateResponse).item).toMatchObject({ category: 'planning', categorySource: 'auto' });
    expect(await catalogItem(id)).toMatchObject({ category: 'planning', categorySource: 'auto' });
  });

  it('rejects unknown categories and unknown items', async () => {
    const bad = await app.request(`/api/categories/${enc('skill:user/grill-me')}`, {
      method: 'PUT',
      body: JSON.stringify({ category: 'shipping' }),
    });
    expect(bad.status).toBe(400);
    const missing = await app.request(`/api/categories/${enc('skill:user/nope')}`, {
      method: 'PUT',
      body: JSON.stringify({ category: 'git' }),
    });
    expect(missing.status).toBe(404);
    const noBody = await app.request(`/api/categories/${enc('skill:user/grill-me')}`, { method: 'PUT' });
    expect(noBody.status).toBe(400);
  });
});
