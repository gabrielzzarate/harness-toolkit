import type { CatalogItem, WorkflowStep } from '../catalog/types.js';
import type { Workflow } from '../workflows/parser.js';
import { counterpartId, isCategoryId } from '../categories/categories.js';
import {
  DEFAULT_SECTION_ID,
  DEFAULT_SECTION_NAME,
  STATE_VERSION,
  type ItemSnapshot,
  type PersonalWorkflow,
  type Section,
  type State,
  type TeamMarketplaceSetting,
} from './types.js';

/**
 * Pure State Store operations. Each takes a state and returns a new one,
 * never mutating its input. An operation that changes nothing returns the
 * same object, so callers can skip a write with `next === prev`.
 */

/** The state of a fresh install: no sections, no favorites. */
export function emptyState(): State {
  return { version: STATE_VERSION, sections: [], favorites: {} };
}

/**
 * A catalog item that may carry plugin details. Plugin scanning (#8) adds
 * `plugin` to `CatalogItem`; reading it structurally keeps this working
 * whether or not the scanner provides it yet.
 */
type MaybePluginItem = CatalogItem & { plugin?: { name?: unknown; marketplace?: unknown } };

/** The facts about an item worth remembering in case it disappears. */
export function snapshotOf(item: CatalogItem): ItemSnapshot {
  const snapshot: ItemSnapshot = {
    type: item.type,
    scope: item.scope,
    displayName: item.displayName,
    invocationName: item.invocationName,
    description: item.description,
  };
  if (item.sourcePath) snapshot.sourcePath = item.sourcePath;
  if (item.scope === 'plugin') {
    const plugin = pluginOf(item as MaybePluginItem);
    if (plugin) snapshot.plugin = plugin;
  }
  return snapshot;
}

/**
 * The plugin behind a plugin-scoped item: from the scanner's `plugin` field
 * when present, else the namespace in the ID (`skill:plugin/<plugin>:<name>`),
 * which has no marketplace.
 */
function pluginOf(item: MaybePluginItem): ItemSnapshot['plugin'] {
  const fromScanner = item.plugin;
  const fromId = /^[a-z]+:plugin\/([^:/]+):/.exec(item.id)?.[1];
  const name = typeof fromScanner?.name === 'string' && fromScanner.name ? fromScanner.name : fromId;
  if (!name) return undefined;
  const marketplace = typeof fromScanner?.marketplace === 'string' && fromScanner.marketplace;
  return marketplace ? { name, marketplace } : { name };
}

/**
 * Favorites an item, appending it to `sectionId` (default: the default
 * section, created if needed).
 *
 * Favoriting an item that is already a favorite is a no-op, unless a section
 * is given and the item is in a different one: then it moves to the end of
 * that section. Throws `StateOperationError('not-found')` for an unknown
 * section other than the default, which is always (re)created on demand.
 */
export function addFavorite(
  state: State,
  id: string,
  snapshot: ItemSnapshot,
  now: Date = new Date(),
  sectionId?: string,
): State {
  const target = sectionId ?? DEFAULT_SECTION_ID;

  if (state.favorites[id]) {
    if (sectionId === undefined || sectionOf(state, id)?.id === target) return state;
    const withTarget = target === DEFAULT_SECTION_ID ? withDefaultSection(state) : state;
    return moveFavorite(withTarget, id, target);
  }

  const withTarget = target === DEFAULT_SECTION_ID ? withDefaultSection(state) : state;
  requireSection(withTarget, target);

  return {
    ...withTarget,
    sections: withTarget.sections.map((section) =>
      section.id === target ? { ...section, itemIds: [...section.itemIds, id] } : section,
    ),
    favorites: { ...state.favorites, [id]: { addedAt: now.toISOString(), snapshot: { ...snapshot } } },
  };
}

/**
 * Unfavorites an item, removing it from whichever section holds it. Sections
 * are kept even when they become empty. Removing a non-favorite is a no-op.
 */
export function removeFavorite(state: State, id: string): State {
  const inSection = state.sections.some((section) => section.itemIds.includes(id));
  if (!state.favorites[id] && !inSection) return state;

  const { [id]: _removed, ...favorites } = state.favorites;
  return {
    ...state,
    sections: state.sections.map((section) =>
      section.itemIds.includes(id)
        ? { ...section, itemIds: section.itemIds.filter((itemId) => itemId !== id) }
        : section,
    ),
    favorites,
  };
}

/**
 * Updates each favorite's snapshot from the current catalog, so a favorite
 * that later disappears is remembered as it last looked. Favorites missing
 * from the catalog keep their old snapshot.
 */
export function refreshSnapshots(state: State, items: readonly CatalogItem[]): State {
  const byId = new Map(items.map((item) => [item.id, item]));
  state = followTeamInstalls(state, byId);
  let changed = false;
  const favorites: State['favorites'] = {};

  for (const [id, favorite] of Object.entries(state.favorites)) {
    const item = byId.get(id);
    const fresh = item ? snapshotOf(item) : undefined;
    if (fresh && !sameSnapshot(fresh, favorite.snapshot)) {
      favorites[id] = { ...favorite, snapshot: fresh };
      changed = true;
    } else {
      favorites[id] = favorite;
    }
  }

  return changed ? { ...state, favorites } : state;
}

/**
 * A team marketplace plugin's items change ID when it is installed
 * (`skill:team/p:x` becomes `skill:plugin/p:x`) and back when it is
 * uninstalled. When a favorite's ID has gone missing but its counterpart in
 * the other scope is in the catalog, carry the favorite over to that ID, in
 * place, so it doesn't turn into a ghost card.
 */
function followTeamInstalls(state: State, byId: ReadonlyMap<string, CatalogItem>): State {
  const renames = new Map<string, string>();
  for (const id of Object.keys(state.favorites)) {
    if (byId.has(id)) continue;
    const match = /^([a-z]+):(team|plugin)\/(.+)$/.exec(id);
    if (!match) continue;
    const [, type, scope, rest] = match;
    const counterpart = `${type}:${scope === 'team' ? 'plugin' : 'team'}/${rest}`;
    if (byId.has(counterpart) && !(counterpart in state.favorites)) renames.set(id, counterpart);
  }
  if (renames.size === 0) return state;

  const favorites: State['favorites'] = {};
  for (const [id, favorite] of Object.entries(state.favorites)) {
    favorites[renames.get(id) ?? id] = favorite;
  }
  const sections = state.sections.map((section) => ({
    ...section,
    itemIds: section.itemIds.map((id) => renames.get(id) ?? id),
  }));
  return { ...state, sections, favorites };
}

function sameSnapshot(a: ItemSnapshot, b: ItemSnapshot): boolean {
  return (
    a.type === b.type &&
    a.scope === b.scope &&
    a.displayName === b.displayName &&
    a.invocationName === b.invocationName &&
    a.description === b.description &&
    a.sourcePath === b.sourcePath &&
    a.plugin?.name === b.plugin?.name &&
    a.plugin?.marketplace === b.plugin?.marketplace
  );
}

/**
 * Why a section or move operation was refused:
 * - `not-found`: an unknown section or favorite ID
 * - `invalid`: a bad argument, such as a blank section name
 * - `conflict`: the operation would lose track of favorites (deleting the
 *   default section while it still holds some)
 */
export type StateOperationErrorCode = 'not-found' | 'invalid' | 'conflict';

/** Thrown by operations whose arguments don't fit the state. */
export class StateOperationError extends Error {
  constructor(
    readonly code: StateOperationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'StateOperationError';
  }
}

/**
 * Adds an empty section named `name` (trimmed) at the end of the list. Its
 * ID is a slug of the name made unique (`planning`, `planning-2`, ...) and
 * never `default`; renaming a section keeps its ID. Use `nextSectionId` to
 * learn the ID beforehand. Throws `invalid` for a blank name.
 */
export function createSection(state: State, name: string): State {
  const trimmed = validName(name);
  return {
    ...state,
    sections: [...state.sections, { id: uniqueSectionId(state, trimmed), name: trimmed, itemIds: [] }],
  };
}

/** The ID `createSection(state, name)` would give its new section. */
export function nextSectionId(state: State, name: string): string {
  return uniqueSectionId(state, validName(name));
}

/**
 * Renames a section, the default one included (its ID stays `default`, so
 * new favorites keep landing in it). Throws `not-found` for an unknown
 * section and `invalid` for a blank name.
 */
export function renameSection(state: State, sectionId: string, name: string): State {
  const trimmed = validName(name);
  const section = requireSection(state, sectionId);
  if (section.name === trimmed) return state;
  return {
    ...state,
    sections: state.sections.map((s) => (s.id === sectionId ? { ...s, name: trimmed } : s)),
  };
}

/**
 * Moves a section to `position` in the section list (0 = first). Positions
 * past either end are clamped. Throws `not-found` for an unknown section.
 */
export function moveSection(state: State, sectionId: string, position: number): State {
  const from = state.sections.findIndex((s) => s.id === sectionId);
  if (from === -1) throw notFoundSection(sectionId);
  const to = clamp(position, 0, state.sections.length - 1);
  if (to === from) return state;
  return { ...state, sections: arrayMove(state.sections, from, to) };
}

/**
 * Deletes a section. Its favorites are never dropped: they move, in order, to
 * the end of the default section, which is recreated at the end of the list
 * if it had been deleted.
 *
 * The default section itself can be deleted only while empty (`conflict`
 * otherwise), since there is no obvious other home for its favorites.
 * Favoriting an item without choosing a section recreates it. Throws
 * `not-found` for an unknown section.
 */
export function deleteSection(state: State, sectionId: string): State {
  const section = requireSection(state, sectionId);
  if (sectionId === DEFAULT_SECTION_ID && section.itemIds.length > 0) {
    throw new StateOperationError(
      'conflict',
      `The default section still holds ${section.itemIds.length} favorite(s); move or remove them first`,
    );
  }

  const remaining: State = { ...state, sections: state.sections.filter((s) => s.id !== sectionId) };
  if (section.itemIds.length === 0) return remaining;

  const withDefault = withDefaultSection(remaining);
  return {
    ...withDefault,
    sections: withDefault.sections.map((s) =>
      s.id === DEFAULT_SECTION_ID ? { ...s, itemIds: [...s.itemIds, ...section.itemIds] } : s,
    ),
  };
}

/**
 * Moves a favorite to `position` in section `sectionId`, which may be the
 * section it's already in. `position` is the index the favorite ends up at,
 * clamped to the section's bounds; omitting it appends. Throws `not-found`
 * for an unknown favorite or section.
 */
export function moveFavorite(state: State, itemId: string, sectionId: string, position?: number): State {
  const from = sectionOf(state, itemId);
  if (!from || !state.favorites[itemId]) {
    throw new StateOperationError('not-found', `${itemId} is not a favorite`);
  }
  const target = requireSection(state, sectionId);

  const targetIds = target.itemIds.filter((id) => id !== itemId);
  const to = position === undefined ? targetIds.length : clamp(position, 0, targetIds.length);
  if (from.id === sectionId && from.itemIds.indexOf(itemId) === to) return state;
  targetIds.splice(to, 0, itemId);

  return {
    ...state,
    sections: state.sections.map((s) => {
      if (s.id === sectionId) return { ...s, itemIds: targetIds };
      if (s.id === from.id) return { ...s, itemIds: s.itemIds.filter((id) => id !== itemId) };
      return s;
    }),
  };
}

function sectionOf(state: State, itemId: string): Section | undefined {
  return state.sections.find((s) => s.itemIds.includes(itemId));
}

function requireSection(state: State, sectionId: string): Section {
  const section = state.sections.find((s) => s.id === sectionId);
  if (!section) throw notFoundSection(sectionId);
  return section;
}

function notFoundSection(sectionId: string): StateOperationError {
  return new StateOperationError('not-found', `No section with ID ${sectionId}`);
}

function withDefaultSection(state: State): State {
  if (state.sections.some((s) => s.id === DEFAULT_SECTION_ID)) return state;
  return {
    ...state,
    sections: [...state.sections, { id: DEFAULT_SECTION_ID, name: DEFAULT_SECTION_NAME, itemIds: [] }],
  };
}

function validName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) throw new StateOperationError('invalid', 'Section name must not be blank');
  return trimmed;
}

function uniqueSectionId(state: State, name: string): string {
  const base =
    name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section';
  const taken = new Set([DEFAULT_SECTION_ID, ...state.sections.map((s) => s.id)]);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Clamps to [min, max]; fractions truncate, NaN counts as min. */
function clamp(value: number, min: number, max: number): number {
  const n = Number.isNaN(value) ? min : Number.isFinite(value) ? Math.trunc(value) : value;
  return Math.min(max, Math.max(min, n));
}

function arrayMove<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved as T);
  return next;
}

/**
 * Sets the team marketplace, or `null` to have none (skipping the first-run
 * picker counts). Names and sources are trimmed; a blank source is dropped.
 * Throws `invalid` for a blank name. Setting the same value is a no-op.
 */
export function setTeamMarketplace(state: State, setting: TeamMarketplaceSetting | null): State {
  let next: TeamMarketplaceSetting | null = null;
  if (setting !== null) {
    const name = typeof setting.name === 'string' ? setting.name.trim() : '';
    if (!name) throw new StateOperationError('invalid', 'Marketplace name must not be blank');
    const source = typeof setting.source === 'string' ? setting.source.trim() : '';
    next = source ? { name, source } : { name };
  }
  const current = state.teamMarketplace;
  if (current === null && next === null) return state;
  if (current && next && current.name === next.name && current.source === next.source) return state;
  return { ...state, teamMarketplace: next };
}

/** Records that the welcome modal was closed, so it doesn't open on its own again. */
export function markWelcomeSeen(state: State): State {
  return state.welcomeSeen === true ? state : { ...state, welcomeSeen: true };
}

// ---- Personal workflows (#15) -------------------------------------------------

/** The catalog item ID of the personal workflow named `name`. */
export function personalWorkflowId(name: string): string {
  return `workflow:personal/${name}`;
}

/** What a personal workflow is made of, as the editor sends it. */
export type WorkflowInput = Pick<Workflow, 'title' | 'steps'> & Partial<Pick<Workflow, 'description' | 'body'>>;

/** Lower-case letters, digits, and single dashes; no leading or trailing dash. */
const WORKFLOW_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Whether `name` is a valid personal workflow name (a slug like `plan-to-issues`). */
export function isWorkflowName(name: string): boolean {
  return WORKFLOW_NAME.test(name);
}

/**
 * Adds a personal workflow. Its name is `options.name` when given (it must
 * be a slug like `plan-to-issues`, and not taken: `invalid` / `conflict`),
 * else a slug of the title made unique (`plan`, `plan-2`, ...). Use
 * `nextWorkflowName` to learn the name beforehand.
 *
 * The workflow is normalized (see `normalizeWorkflow`) and must have a title
 * and at least one step (`invalid` otherwise).
 */
export function createWorkflow(state: State, input: WorkflowInput, options: { name?: string; now?: Date } = {}): State {
  const workflow = normalizeWorkflow(input);
  const name =
    options.name === undefined ? uniqueWorkflowName(state, workflow.title) : requireFreeName(state, options.name);
  const at = (options.now ?? new Date()).toISOString();
  return {
    ...state,
    workflows: { ...state.workflows, [name]: { ...workflow, createdAt: at, updatedAt: at } },
  };
}

/** The name `createWorkflow(state, input)` would give a workflow titled `title`. */
export function nextWorkflowName(state: State, title: string): string {
  return uniqueWorkflowName(state, validTitle(title));
}

/**
 * Changes a personal workflow. Each field present in `change` replaces the
 * stored one; `steps` replaces the whole list, which is how steps are added,
 * removed, reordered, and their notes edited (see `core/workflows/steps.ts`).
 * The name never changes, so favorites and links survive a retitle.
 *
 * Same validation as `createWorkflow`. Throws `not-found` for an unknown
 * name. A change that leaves the workflow as it was is a no-op (the same
 * state object, so nothing is written).
 */
export function updateWorkflow(
  state: State,
  name: string,
  change: Partial<WorkflowInput>,
  now: Date = new Date(),
): State {
  const current = requireWorkflow(state, name);
  const next = normalizeWorkflow({
    title: change.title ?? current.title,
    description: change.description ?? current.description,
    body: change.body ?? current.body,
    steps: change.steps ?? current.steps,
  });
  if (sameWorkflow(current, next)) return state;
  return {
    ...state,
    workflows: { ...state.workflows, [name]: { ...current, ...next, updatedAt: now.toISOString() } },
  };
}

/**
 * Deletes a personal workflow. If it was a favorite, the favorite goes too,
 * in the same write: deleting is something you did here on purpose, and
 * there'd be nothing to reinstall, so a ghost card would only be clutter.
 * Throws `not-found` for an unknown name.
 */
export function deleteWorkflow(state: State, name: string): State {
  requireWorkflow(state, name);
  const { [name]: _deleted, ...workflows } = state.workflows!;
  return removeFavorite({ ...state, workflows }, personalWorkflowId(name));
}

/**
 * A workflow as it's stored: title, description, and step references
 * trimmed; the description on one line; notes trimmed and dropped when
 * blank; the body without leading blank lines or trailing whitespace. These
 * are the same normalizations `serializeWorkflow` and `parseWorkflow` apply,
 * so a stored workflow survives export and re-import unchanged.
 *
 * Throws `invalid` for a blank title, no steps, or a step without a
 * reference, and for fields of the wrong type (input from the API).
 */
export function normalizeWorkflow(input: WorkflowInput): Workflow {
  const title = validTitle(input.title);
  const description = optionalText(input.description, 'description').replace(/\s+/g, ' ').trim();
  const body = optionalText(input.body, 'body')
    .replace(/^(?:[ \t]*\r?\n)+/, '')
    .trimEnd();
  if (!Array.isArray(input.steps)) throw invalidWorkflow('"steps" must be a list');
  if (input.steps.length === 0) throw invalidWorkflow('A workflow needs at least one step');
  const steps = input.steps.map((step: unknown, index): WorkflowStep => {
    const label = `Step ${index + 1}`;
    if (typeof step !== 'object' || step === null || Array.isArray(step)) {
      throw invalidWorkflow(`${label} must be { use, notes? }`);
    }
    const { use, notes } = step as Record<string, unknown>;
    const reference = typeof use === 'string' ? use.trim() : '';
    if (!reference) throw invalidWorkflow(`${label} needs an item to use`);
    if (notes !== undefined && notes !== null && typeof notes !== 'string') {
      throw invalidWorkflow(`${label}'s notes must be text`);
    }
    const trimmed = typeof notes === 'string' ? notes.trim() : '';
    return trimmed ? { use: reference, notes: trimmed } : { use: reference };
  });
  return { title, description, steps, body };
}

function validTitle(title: unknown): string {
  const trimmed = typeof title === 'string' ? title.trim() : '';
  if (!trimmed) throw invalidWorkflow('A workflow needs a title');
  return trimmed;
}

function optionalText(value: unknown, field: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw invalidWorkflow(`"${field}" must be text`);
  return value;
}

function invalidWorkflow(message: string): StateOperationError {
  return new StateOperationError('invalid', message);
}

function requireWorkflow(state: State, name: string): PersonalWorkflow {
  const workflow = Object.hasOwn(state.workflows ?? {}, name) ? state.workflows![name] : undefined;
  if (!workflow) throw new StateOperationError('not-found', `No personal workflow named ${name}`);
  return workflow;
}

function requireFreeName(state: State, name: string): string {
  if (!isWorkflowName(name)) {
    throw invalidWorkflow(
      `Workflow names are lower-case letters, digits, and dashes, like plan-to-issues (got "${name}")`,
    );
  }
  if (Object.hasOwn(state.workflows ?? {}, name)) {
    throw new StateOperationError('conflict', `A personal workflow named ${name} already exists`);
  }
  return name;
}

function uniqueWorkflowName(state: State, title: string): string {
  // Capped, since the name ends up in URLs and as the exported file name.
  const base = slugify(title).slice(0, 60).replace(/-+$/, '') || 'workflow';
  const taken = (name: string) => Object.hasOwn(state.workflows ?? {}, name);
  if (!taken(base)) return base;
  let n = 2;
  while (taken(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** `Plan → Ship!` → `plan-ship`: lower-case letters and digits joined by single dashes. */
function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function sameWorkflow(a: Workflow, b: Workflow): boolean {
  return (
    a.title === b.title &&
    a.description === b.description &&
    a.body === b.body &&
    a.steps.length === b.steps.length &&
    a.steps.every((step, i) => step.use === b.steps[i]!.use && step.notes === b.steps[i]!.notes)
  );
}

// ---- Category overrides (#30) ----

/**
 * The saved category overrides. A hand-edited value that isn't an object
 * counts as none; entries naming unknown categories are kept on disk but
 * ignored by the Categorizer.
 */
export function categoryOverridesOf(state: State): Record<string, string> {
  const overrides: unknown = state.categoryOverrides;
  return typeof overrides === 'object' && overrides !== null && !Array.isArray(overrides)
    ? (overrides as Record<string, string>)
    : {};
}

/**
 * Files item `itemId` under `category`, overriding its frontmatter and the
 * automatic guess. An override saved under the item's team↔plugin
 * counterpart ID (see `counterpartId`) is replaced, so there's only ever one.
 * Throws `invalid` for an unknown category. Setting the same value is a no-op.
 */
export function setCategoryOverride(state: State, itemId: string, category: string): State {
  if (!isCategoryId(category)) {
    throw new StateOperationError('invalid', `Unknown category ${JSON.stringify(category)}`);
  }
  const current = categoryOverridesOf(state);
  const other = counterpartId(itemId);
  const hasOther = other !== undefined && other in current;
  if (current[itemId] === category && !hasOther) return state;
  const next = Object.fromEntries(Object.entries(current).filter(([id]) => id !== other));
  return { ...state, categoryOverrides: { ...next, [itemId]: category } as State['categoryOverrides'] };
}

/**
 * Drops item `itemId`'s override (and any under its team↔plugin
 * counterpart), so its category goes back to frontmatter or the automatic
 * guess. Clearing an item with no override is a no-op.
 */
export function clearCategoryOverride(state: State, itemId: string): State {
  const current = categoryOverridesOf(state);
  const ids = [itemId, counterpartId(itemId)].filter((id): id is string => id !== undefined && id in current);
  if (ids.length === 0) return state;
  const next = Object.fromEntries(Object.entries(current).filter(([id]) => !ids.includes(id)));
  if (Object.keys(next).length === 0) {
    const { categoryOverrides: _dropped, ...rest } = state;
    return rest;
  }
  return { ...state, categoryOverrides: next as State['categoryOverrides'] };
}
