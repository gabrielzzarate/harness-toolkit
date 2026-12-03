import { Hono } from 'hono';
import { listMarketplaces, readMarketplace, summarize } from '../core/marketplace/reader.js';
import type { MarketplacesResponse, SettingsResponse, TeamMarketplaceSetting } from '../core/marketplace/types.js';
import { markWelcomeSeen, setTeamMarketplace, StateOperationError } from '../core/state/operations.js';
import { StateVersionError, type StateStore } from '../core/state/store.js';
import type { State } from '../core/state/types.js';
import { readBody } from './favorites.js';

export interface SettingsRoutesOptions {
  store: StateStore;
  knownMarketplacesFile: string;
  installedPluginsFile: string;
  /** Called after the setting is saved: rescan the catalog and notify other tabs (#12). */
  onChange?: () => Promise<void> | void;
}

/**
 * Settings and the team marketplace picker (#13).
 *
 *   GET /api/settings       { teamMarketplace, firstRun, welcomeSeen, team? }
 *   PUT /api/settings       body: { teamMarketplace?: { name, source? } | null, welcomeSeen?: true },
 *                           at least one of them; returns the same as GET
 *   GET /api/marketplaces   marketplaces registered with Claude Code, for the picker
 *
 * Errors: 400 bad body, 409 a state file from a newer version.
 */
export function settingsRoutes({ store, knownMarketplacesFile, installedPluginsFile, onChange }: SettingsRoutesOptions): Hono {
  const app = new Hono();

  async function settingsOf(state: State): Promise<SettingsResponse> {
    const setting = state.teamMarketplace;
    const body: SettingsResponse = {
      teamMarketplace: setting ?? null,
      firstRun: setting === undefined,
      welcomeSeen: state.welcomeSeen === true,
    };
    if (setting) {
      const read = await readMarketplace({ ...setting, knownMarketplacesFile, installedPluginsFile });
      body.team = summarize(read);
    }
    return body;
  }

  app.get('/api/settings', async (c) => c.json(await settingsOf(await store.read())));

  app.put('/api/settings', async (c) => {
    const body = await readBody(c);
    const hasTeam = 'teamMarketplace' in body;
    const hasWelcome = 'welcomeSeen' in body;
    if (!hasTeam && !hasWelcome) throw invalid('Expected "teamMarketplace" or "welcomeSeen"');
    if (hasWelcome && body.welcomeSeen !== true) throw invalid('"welcomeSeen" can only be set to true');
    const setting = hasTeam ? parseSetting(body.teamMarketplace) : undefined;
    const state = await store.update((s) => {
      let next = hasWelcome ? markWelcomeSeen(s) : s;
      if (setting !== undefined) next = setTeamMarketplace(next, setting);
      return next;
    });
    // Only the team marketplace changes the catalog.
    if (hasTeam) await onChange?.();
    return c.json(await settingsOf(state));
  });

  app.get('/api/marketplaces', async (c) =>
    c.json((await listMarketplaces(knownMarketplacesFile)) satisfies MarketplacesResponse),
  );

  app.onError((err, c) => {
    if (err instanceof StateOperationError) return c.json({ error: err.message }, err.code === 'invalid' ? 400 : 409);
    if (err instanceof StateVersionError) return c.json({ error: err.message }, 409);
    console.error(err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}

function invalid(message: string): StateOperationError {
  return new StateOperationError('invalid', message);
}

function parseSetting(value: unknown): TeamMarketplaceSetting | null {
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('"teamMarketplace" must be an object or null');
  const { name, source } = value as Record<string, unknown>;
  if (typeof name !== 'string') throw invalid('"teamMarketplace.name" must be a string');
  if (source !== undefined && source !== null && typeof source !== 'string') {
    throw invalid('"teamMarketplace.source" must be a string');
  }
  return typeof source === 'string' ? { name, source } : { name };
}
