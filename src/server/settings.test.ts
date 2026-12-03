import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SettingsResponse } from '../core/marketplace/types.js';
import { createApp } from './app.js';

let tmp: string;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-settings-'));
  await mkdir(join(tmp, 'claude'), { recursive: true });
  app = createApp({ claudeDir: join(tmp, 'claude'), statePath: join(tmp, 'state.json') });
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function settings(): Promise<SettingsResponse> {
  return (await (await app.request('/api/settings')).json()) as SettingsResponse;
}

function put(body: unknown) {
  return app.request('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('welcome modal setting', () => {
  it('is unseen on a fresh state file', async () => {
    expect(await settings()).toMatchObject({ welcomeSeen: false, firstRun: true });
  });

  it('saves welcomeSeen without answering the team marketplace question', async () => {
    const res = await put({ welcomeSeen: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ welcomeSeen: true, firstRun: true });
    expect(await settings()).toMatchObject({ welcomeSeen: true, firstRun: true });
    const file = JSON.parse(await readFile(join(tmp, 'state.json'), 'utf8')) as { welcomeSeen?: boolean };
    expect(file.welcomeSeen).toBe(true);
  });

  it('keeps welcomeSeen when the team marketplace is saved later', async () => {
    await put({ welcomeSeen: true });
    await put({ teamMarketplace: null });
    expect(await settings()).toMatchObject({ welcomeSeen: true, firstRun: false, teamMarketplace: null });
  });

  it('rejects a body with neither setting, or welcomeSeen other than true', async () => {
    expect((await put({})).status).toBe(400);
    expect((await put({ welcomeSeen: false })).status).toBe(400);
  });
});
