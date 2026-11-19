import type { CatalogItem } from '../catalog/types.js';

/**
 * Client-side catalog search for the ⌘K palette. Pure TS, no DOM or React.
 *
 * Ranking:
 *   1. Tier. An item is ranked by the best field it matches:
 *      name (invocation or display name) > description > body.
 *   2. Score within the tier (higher is better).
 *   3. Favorites before non-favorites, then alphabetical by invocation name.
 *
 * Matching per tier:
 *   - name: fuzzy subsequence ("gm" matches "grill-me"), with bonuses for
 *     consecutive characters and word starts (after `-`, `_`, `:`, `/`, `.`,
 *     spaces, or a camelCase hump), so `plugin:name` items match on `name`.
 *     Whitespace in the query is ignored, and a leading `/` or `@` is
 *     stripped so pasting a trigger works.
 *   - description: every query term must appear, either as a substring or
 *     fuzzily inside a single word ("rvw" matches "review").
 *   - body: every query term must appear as a substring. Bodies are long, so
 *     fuzzy matching there would match almost anything.
 *
 * An empty query lists favorites first, then everything else, each
 * alphabetical by invocation name.
 */

/** The item fields search reads. */
export type SearchableItem = Pick<CatalogItem, 'id' | 'invocationName' | 'displayName' | 'description' | 'body'>;

export type MatchTier = 'name' | 'description' | 'body';

export interface SearchResult<T extends SearchableItem> {
  item: T;
  /** Which field matched. Undefined for an empty query (everything is listed). */
  tier?: MatchTier;
  score: number;
  /** For name matches: the matched name and the character positions that matched, for highlighting. */
  nameMatch?: { field: 'invocationName' | 'displayName'; positions: number[] };
}

export interface SearchOptions {
  favoriteIds?: ReadonlySet<string>;
  /** Maximum number of results to return. Default: unlimited. */
  limit?: number;
}

export interface SearchOutcome<T extends SearchableItem> {
  results: SearchResult<T>[];
  /** Number of matches before `limit` was applied. */
  total: number;
}

interface IndexedItem<T extends SearchableItem> {
  item: T;
  description: string;
  body: string;
}

/** Lowercased copies of the long text fields, built once per catalog. */
export interface SearchIndex<T extends SearchableItem> {
  entries: IndexedItem<T>[];
}

export function buildSearchIndex<T extends SearchableItem>(items: readonly T[]): SearchIndex<T> {
  return {
    entries: items.map((item) => ({
      item,
      description: (item.description ?? '').toLowerCase(),
      body: (item.body ?? '').toLowerCase(),
    })),
  };
}

const TIER_RANK: Record<MatchTier, number> = { name: 0, description: 1, body: 2 };

export function search<T extends SearchableItem>(
  index: SearchIndex<T>,
  query: string,
  options: SearchOptions = {},
): SearchOutcome<T> {
  const favorites = options.favoriteIds ?? new Set<string>();
  const normalized = query.trim().toLowerCase();

  let results: SearchResult<T>[];
  if (!normalized) {
    results = index.entries.map(({ item }) => ({ item, score: 0 }));
    results.sort((a, b) => compareFallback(a.item, b.item, favorites));
  } else {
    results = [];
    for (const entry of index.entries) {
      const result = matchEntry(entry, normalized);
      if (result) results.push(result);
    }
    results.sort(
      (a, b) =>
        TIER_RANK[a.tier!] - TIER_RANK[b.tier!] ||
        b.score - a.score ||
        compareFallback(a.item, b.item, favorites),
    );
  }

  const total = results.length;
  if (options.limit !== undefined && results.length > options.limit) results = results.slice(0, options.limit);
  return { results, total };
}

/** Convenience: index and search in one call. Prefer `buildSearchIndex` + `search` when querying repeatedly. */
export function searchCatalog<T extends SearchableItem>(
  items: readonly T[],
  query: string,
  options?: SearchOptions,
): SearchOutcome<T> {
  return search(buildSearchIndex(items), query, options);
}

function compareFallback(a: SearchableItem, b: SearchableItem, favorites: ReadonlySet<string>): number {
  const fa = favorites.has(a.id) ? 0 : 1;
  const fb = favorites.has(b.id) ? 0 : 1;
  return fa - fb || compareText(a.invocationName, b.invocationName) || compareText(a.id, b.id);
}

function compareText(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  return la < lb ? -1 : la > lb ? 1 : 0;
}

function matchEntry<T extends SearchableItem>(entry: IndexedItem<T>, query: string): SearchResult<T> | undefined {
  // Name tier.
  const nameQuery = query.replace(/^[/@]+/, '').replace(/\s+/g, '');
  if (nameQuery) {
    let best: SearchResult<T> | undefined;
    const fields = [
      ['invocationName', entry.item.invocationName],
      ['displayName', entry.item.displayName],
    ] as const;
    for (const [field, text] of fields) {
      const match = fuzzyMatch(nameQuery, text);
      if (match && (!best || match.score > best.score)) {
        best = { item: entry.item, tier: 'name', score: match.score, nameMatch: { field, positions: match.positions } };
      }
    }
    if (best) return best;
  }

  const terms = query.split(/\s+/).filter(Boolean);

  // Description tier.
  const descriptionScore = termsScore(terms, entry.description, true);
  if (descriptionScore !== undefined) return { item: entry.item, tier: 'description', score: descriptionScore };

  // Body tier.
  const bodyScore = termsScore(terms, entry.body, false);
  if (bodyScore !== undefined) return { item: entry.item, tier: 'body', score: bodyScore };

  return undefined;
}

const SEPARATORS = new Set(['-', '_', ':', '/', '.', ' ', '@']);

/** Bonus for a match at position `i` of `original` (original casing), based on what precedes it. */
function boundaryBonus(original: string, i: number): number {
  if (i === 0) return 10;
  const prev = original[i - 1]!;
  if (SEPARATORS.has(prev)) return 8;
  const ch = original[i]!;
  // camelCase hump.
  if (ch !== ch.toLowerCase() && prev === prev.toLowerCase() && prev !== prev.toUpperCase()) return 6;
  return 0;
}

const MATCH_SCORE = 1;
const CONSECUTIVE_BONUS = 6;
const GAP_PENALTY = 1;
const LENGTH_PENALTY = 0.1;
const EXACT_BONUS = 20;

/**
 * Case-insensitive fuzzy subsequence match of `query` in `original`.
 * Returns the best-scoring alignment (positions index into `original`), or
 * undefined if `query` is not a subsequence of it.
 *
 * Exported for tests and highlighting; ranking goes through `search`.
 */
export function fuzzyMatch(query: string, original: string): { score: number; positions: number[] } | undefined {
  query = query.toLowerCase();
  let text = original.toLowerCase();
  // Some characters change length when lowercased; fall back to the original so positions stay aligned.
  if (text.length !== original.length) text = original;
  const m = query.length;
  const n = text.length;
  if (m === 0 || m > n) return undefined;

  // Quick reject: greedy subsequence check.
  let qi = 0;
  for (let i = 0; i < n && qi < m; i++) if (text[i] === query[qi]) qi++;
  if (qi < m) return undefined;

  // dp[j][i]: best score with query[j] matched at text[i]; -Infinity if impossible.
  // Gap penalty is linear, so the best predecessor is tracked with a running max
  // of (dp[j-1][k] + k * GAP_PENALTY), giving O(m * n).
  const NEG = -Infinity;
  const dp: Float64Array[] = [];
  const parent: Int32Array[] = [];
  for (let j = 0; j < m; j++) {
    const row = new Float64Array(n).fill(NEG);
    const par = new Int32Array(n).fill(-1);
    const qc = query[j];
    if (j === 0) {
      for (let i = 0; i < n; i++) {
        if (text[i] === qc) row[i] = MATCH_SCORE + boundaryBonus(original, i);
      }
    } else {
      const prev = dp[j - 1]!;
      let runMax = NEG;
      let runArg = -1;
      for (let i = 1; i < n; i++) {
        // Predecessors k <= i - 2 (non-adjacent): include k = i - 2 in the running max.
        const k = i - 2;
        if (k >= 0 && prev[k]! !== NEG) {
          const v = prev[k]! + k * GAP_PENALTY;
          if (v > runMax) {
            runMax = v;
            runArg = k;
          }
        }
        if (text[i] !== qc) continue;
        const base = MATCH_SCORE + boundaryBonus(original, i);
        let best = NEG;
        let arg = -1;
        // Adjacent predecessor: consecutive bonus, no gap.
        if (prev[i - 1]! !== NEG) {
          best = prev[i - 1]! + base + CONSECUTIVE_BONUS;
          arg = i - 1;
        }
        if (runArg >= 0) {
          const gap = runMax - (i - 1) * GAP_PENALTY + base;
          if (gap > best) {
            best = gap;
            arg = runArg;
          }
        }
        row[i] = best;
        par[i] = arg;
      }
    }
    dp.push(row);
    parent.push(par);
  }

  const last = dp[m - 1]!;
  let end = -1;
  let score = NEG;
  for (let i = 0; i < n; i++) {
    if (last[i]! > score) {
      score = last[i]!;
      end = i;
    }
  }
  if (end < 0) return undefined;

  const positions = new Array<number>(m);
  for (let j = m - 1, i = end; j >= 0; j--) {
    positions[j] = i;
    i = parent[j]![i]!;
  }

  score -= (n - m) * LENGTH_PENALTY;
  if (text === query) score += EXACT_BONUS;
  return { score, positions };
}

/**
 * Every term must be found in `text`. Substring hits score higher than
 * fuzzy within-word hits, and hits at word starts higher still.
 */
function termsScore(terms: string[], text: string, allowFuzzyWords: boolean): number | undefined {
  if (!text || terms.length === 0) return undefined;
  let words: string[] | undefined;
  let total = 0;
  for (const term of terms) {
    const at = text.indexOf(term);
    if (at >= 0) {
      const wordStart = at === 0 || /[^a-z0-9]/.test(text[at - 1]!);
      total += 10 + (wordStart ? 5 : 0) - Math.min(at, 1000) * 0.001;
      continue;
    }
    if (!allowFuzzyWords || term.length < 2) return undefined;
    words ??= text.split(/[^a-z0-9]+/).filter(Boolean);
    let bestWord: number | undefined;
    for (const word of words) {
      const match = fuzzyMatch(term, word);
      if (match && (bestWord === undefined || match.score > bestWord)) bestWord = match.score;
    }
    if (bestWord === undefined) return undefined;
    total += Math.min(bestWord, 9) * 0.5;
  }
  return total;
}

/**
 * Short origin label for an item, e.g. "user", "plugin · superpowers",
 * "project · my-app". Reads optional origin fields defensively, since the
 * scanner's plugin and project fields are still being added.
 */
export function originLabel(item: Pick<CatalogItem, 'scope' | 'invocationName'>): string {
  const source = originSource(item as Pick<CatalogItem, 'scope' | 'invocationName'> & Record<string, unknown>);
  return source ? `${item.scope} · ${source}` : item.scope;
}

function originSource(item: Pick<CatalogItem, 'scope' | 'invocationName'> & Record<string, unknown>): string | undefined {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const nested = (v: unknown, key: string) =>
    v && typeof v === 'object' ? str((v as Record<string, unknown>)[key]) : undefined;
  const basename = (p: string) => p.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || p;

  if (item.scope === 'plugin') {
    return (
      str(item.pluginName) ??
      str(item.plugin) ??
      nested(item.plugin, 'name') ??
      nested(item.origin, 'pluginName') ??
      nested(item.origin, 'plugin') ??
      (item.invocationName.includes(':') ? item.invocationName.split(':')[0] : undefined)
    );
  }
  if (item.scope === 'project') {
    const name =
      str(item.projectName) ??
      nested(item.project, 'name') ??
      nested(item.origin, 'projectName');
    if (name) return name;
    const path =
      str(item.projectPath) ?? str(item.project) ?? nested(item.project, 'path') ?? nested(item.origin, 'projectPath');
    return path ? basename(path) : undefined;
  }
  if (item.scope === 'team') {
    return str(item.marketplace) ?? nested(item.origin, 'marketplace');
  }
  return undefined;
}
