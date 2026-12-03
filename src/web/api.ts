import type { CatalogItem, CatalogResponse } from '../core/catalog/types.js';
import type { Dashboard } from '../core/dashboard/resolver.js';
import type { ProjectsResponse } from '../core/history/types.js';
import type { MarketplacesResponse, SettingsResponse, TeamMarketplaceSetting } from '../core/marketplace/types.js';
import type { WorkflowInput } from '../core/state/operations.js';
import type { WorkflowSaved } from '../core/state/types.js';

export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogResponse> {
  const res = await fetch('/api/catalog', { signal });
  if (!res.ok) throw new Error(`Catalog request failed (${res.status})`);
  return res.json() as Promise<CatalogResponse>;
}

/** Thrown by `fetchItem` when the server has no item with that ID. */
export class ItemNotFoundError extends Error {
  constructor(id: string) {
    super(`No catalog item with ID ${id}`);
    this.name = 'ItemNotFoundError';
  }
}

export async function fetchItem(id: string, signal?: AbortSignal): Promise<CatalogItem> {
  const res = await fetch(`/api/items/${encodeURIComponent(id)}`, { signal });
  if (res.status === 404) throw new ItemNotFoundError(id);
  if (!res.ok) throw new Error(`Item request failed (${res.status})`);
  return res.json() as Promise<CatalogItem>;
}

export async function fetchDashboard(signal?: AbortSignal): Promise<Dashboard> {
  const res = await fetch('/api/dashboard', { signal });
  if (!res.ok) throw new Error(`Dashboard request failed (${res.status})`);
  return res.json() as Promise<Dashboard>;
}

/** Favorites or unfavorites an item. Resolves with the updated dashboard. */
export async function setFavorite(id: string, favorite: boolean): Promise<Dashboard> {
  const res = await fetch(`/api/favorites/${encodeURIComponent(id)}`, {
    method: favorite ? 'PUT' : 'DELETE',
  });
  if (!res.ok) throw new Error(`Favorite request failed (${res.status})`);
  return res.json() as Promise<Dashboard>;
}

/** Projects discovered from prompt history (#9). */
export async function fetchProjects(signal?: AbortSignal): Promise<ProjectsResponse> {
  const res = await fetch('/api/projects', { signal });
  if (!res.ok) throw new Error(`Projects request failed (${res.status})`);
  return res.json() as Promise<ProjectsResponse>;
}

/** Re-reads prompt history for new or deleted projects (#9). */
export async function rescanProjects(): Promise<ProjectsResponse> {
  const res = await fetch('/api/projects/rescan', { method: 'POST' });
  if (!res.ok) throw new Error(`Project rescan failed (${res.status})`);
  return res.json() as Promise<ProjectsResponse>;
}

// ---- Sections and moves (#6) ----

/** Sends a dashboard mutation; rejects with the server's error message. */
async function mutateDashboard(method: string, path: string, body?: unknown): Promise<Dashboard> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const error = await res
      .json()
      .then((json: { error?: string }) => json.error)
      .catch(() => undefined);
    throw new Error(error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<Dashboard>;
}

/** Favorites an item into a section, or moves an existing favorite to the end of it. */
export function favoriteInto(id: string, sectionId: string): Promise<Dashboard> {
  return mutateDashboard('PUT', `/api/favorites/${encodeURIComponent(id)}`, { sectionId });
}

/** Moves a favorite to `position` (0-based) in a section. */
export function moveFavorite(id: string, sectionId: string, position?: number): Promise<Dashboard> {
  return mutateDashboard('PATCH', `/api/favorites/${encodeURIComponent(id)}`, { sectionId, position });
}

export function createSection(name: string): Promise<Dashboard> {
  return mutateDashboard('POST', '/api/sections', { name });
}

/** Renames and/or moves a section to `position` (0-based). */
export function updateSection(id: string, change: { name?: string; position?: number }): Promise<Dashboard> {
  return mutateDashboard('PATCH', `/api/sections/${encodeURIComponent(id)}`, change);
}

/** Deletes a section; its favorites move to the default section. */
export function deleteSection(id: string): Promise<Dashboard> {
  return mutateDashboard('DELETE', `/api/sections/${encodeURIComponent(id)}`);
}

// ---- Usage (#10) ----
import type { UsageResponse } from '../core/history/types.js';

/** Usage stats from prompt history, computed fresh by the server on each request. */
export async function fetchUsage(signal?: AbortSignal): Promise<UsageResponse> {
  const res = await fetch('/api/usage', { signal });
  if (!res.ok) throw new Error(`Usage request failed (${res.status})`);
  return res.json() as Promise<UsageResponse>;
}

// ---- Settings and the team marketplace (#13) ----

/** The team marketplace setting, plus what the Marketplace Reader found for it. */
export async function fetchSettings(signal?: AbortSignal): Promise<SettingsResponse> {
  const res = await fetch('/api/settings', { signal });
  if (!res.ok) throw new Error(`Settings request failed (${res.status})`);
  return res.json() as Promise<SettingsResponse>;
}

/** Chooses the team marketplace, or `null` for none (also how the first-run picker is skipped). */
export async function saveTeamMarketplace(teamMarketplace: TeamMarketplaceSetting | null): Promise<SettingsResponse> {
  const res = await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ teamMarketplace }),
  });
  if (!res.ok) {
    const error = await res
      .json()
      .then((json: { error?: string }) => json.error)
      .catch(() => undefined);
    throw new Error(error ?? `Saving settings failed (${res.status})`);
  }
  return res.json() as Promise<SettingsResponse>;
}

/** Records that the welcome modal was closed, so it only opens again from the header. */
export async function markWelcomeSeen(): Promise<void> {
  const res = await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ welcomeSeen: true }),
  });
  if (!res.ok) throw new Error(`Saving settings failed (${res.status})`);
}

/** Marketplaces registered with Claude Code, for the picker. */
export async function fetchMarketplaces(signal?: AbortSignal): Promise<MarketplacesResponse> {
  const res = await fetch('/api/marketplaces', { signal });
  if (!res.ok) throw new Error(`Marketplaces request failed (${res.status})`);
  return res.json() as Promise<MarketplacesResponse>;
}

// ---- Personal workflows (#15) ----

async function sendJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const error = await res
      .json()
      .then((json: { error?: string }) => json.error)
      .catch(() => undefined);
    throw new Error(error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

/** Creates a personal workflow, named after its title. Rejects with the server's validation message. */
export function createWorkflow(workflow: WorkflowInput): Promise<WorkflowSaved> {
  return sendJson('POST', '/api/workflows', workflow);
}

export function updateWorkflow(name: string, workflow: WorkflowInput): Promise<WorkflowSaved> {
  return sendJson('PUT', `/api/workflows/${encodeURIComponent(name)}`, workflow);
}

/** Deletes a personal workflow, and its favorite if it had one. */
export function deleteWorkflow(name: string): Promise<{ name: string; id: string }> {
  return sendJson('DELETE', `/api/workflows/${encodeURIComponent(name)}`);
}

/** Downloads the workflow as `<name>.md`, in the team workflow format. */
export function workflowExportUrl(name: string): string {
  return `/api/workflows/${encodeURIComponent(name)}/export`;
}

// ---- Categories (#30) ----
import type { CategoryUpdateResponse } from '../core/categories/categories.js';

/**
 * Files an item under `category` (overriding frontmatter and the automatic
 * guess), or with `null` resets it. Resolves with the item as the refreshed
 * catalog has it.
 */
export async function setItemCategory(id: string, category: string | null): Promise<CategoryUpdateResponse> {
  const res = await fetch(`/api/categories/${encodeURIComponent(id)}`, {
    method: category === null ? 'DELETE' : 'PUT',
    headers: category === null ? undefined : { 'Content-Type': 'application/json' },
    body: category === null ? undefined : JSON.stringify({ category }),
  });
  if (!res.ok) {
    const error = await res
      .json()
      .then((json: { error?: string }) => json.error)
      .catch(() => undefined);
    throw new Error(error ?? `Category request failed (${res.status})`);
  }
  return res.json() as Promise<CategoryUpdateResponse>;
}
