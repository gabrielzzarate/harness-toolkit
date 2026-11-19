import type { CatalogItem } from '../catalog/types.js';

/**
 * The Categorizer (#30): puts every catalog item in one task-based category.
 * Pure TS, no Node or DOM, so the server and the browser share the list.
 *
 * Precedence:
 *   1. a manual override saved in the state file;
 *   2. a `category:` field in the item's frontmatter (the ID or the label,
 *      any case; an unknown value is ignored with a warning);
 *   3. an automatic guess (see `guessCategory`).
 */

/** The categories, in display order. "Other" is always last. */
export const CATEGORIES = [
  { id: 'planning', label: 'Planning' },
  { id: 'code-review', label: 'Code review' },
  { id: 'debugging', label: 'Debugging' },
  { id: 'testing', label: 'Testing' },
  { id: 'writing', label: 'Writing & docs' },
  { id: 'git', label: 'Git & PRs' },
  { id: 'deploy', label: 'Deploy & infra' },
  { id: 'data', label: 'Data & databases' },
  { id: 'design', label: 'Design & UI' },
  { id: 'research', label: 'Research' },
  { id: 'security', label: 'Security' },
  { id: 'tooling', label: 'Tooling & setup' },
  { id: 'other', label: 'Other' },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]['id'];
export interface Category {
  id: CategoryId;
  label: string;
}

/**
 * Where an item's category came from: `override` (set by you, in the state
 * file), `frontmatter` (the item's own `category:` field), or `auto` (guessed).
 */
export type CategorySource = 'override' | 'frontmatter' | 'auto';

export const OTHER: CategoryId = 'other';

/** Body of `GET /api/categories`. */
export interface CategoriesResponse {
  categories: Category[];
}

/** Body of `PUT` and `DELETE /api/categories/:id`: the item as the refreshed catalog has it. */
export interface CategoryUpdateResponse {
  item: CatalogItem | null;
}

const BY_ID = new Map<string, Category>(CATEGORIES.map((category) => [category.id, category]));

export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && BY_ID.has(value);
}

/** The label for a category ID; unknown IDs show as "Other". */
export function categoryLabel(id: string | undefined): string {
  return (id && BY_ID.get(id)?.label) || 'Other';
}

/**
 * Reads a category written by a person: its ID or its label, ignoring case
 * and surrounding space (`Deploy & infra`, `deploy`, `CODE-REVIEW`).
 */
export function parseCategory(value: unknown): CategoryId | undefined {
  if (typeof value !== 'string') return undefined;
  const wanted = value.trim().toLowerCase();
  if (!wanted) return undefined;
  return CATEGORIES.find((category) => category.id === wanted || category.label.toLowerCase() === wanted)?.id;
}

/**
 * Marketplace manifest categories that map cleanly onto ours. Broad ones
 * (`development`, `productivity`) don't, so they fall through to "Other".
 */
const MARKETPLACE_CATEGORIES: Record<string, CategoryId> = {
  security: 'security',
  database: 'data',
  databases: 'data',
  data: 'data',
  deployment: 'deploy',
  devops: 'deploy',
  infrastructure: 'deploy',
  monitoring: 'deploy',
  design: 'design',
  testing: 'testing',
  documentation: 'writing',
};

/** Our category for a plugin's marketplace category, when one maps cleanly. */
export function fromMarketplaceCategory(category: string | undefined): CategoryId | undefined {
  return category ? MARKETPLACE_CATEGORIES[category.trim().toLowerCase()] : undefined;
}

// ---- Keyword rules ---------------------------------------------------------

/**
 * Keywords per category. Each entry matches a whole token after splitting
 * names and descriptions on `-`, `_`, `:`, `/`, `.`, spaces, punctuation, and
 * camelCase humps, plus simple inflections (`deploy` matches `deployment`,
 * `review` matches `reviewer`; see `SUFFIXES`). Write two words (`pull
 * request`) for a phrase.
 *
 * `name:` entries only count in an item's name, and only half: words like
 * "agent" or "skill" are in half the descriptions ("Use this agent when...").
 * `weak:` entries count half: real but ambiguous evidence.
 */
interface Rule {
  keywords: string[];
  name?: string[];
  weak?: string[];
}

const RULES: Record<Exclude<CategoryId, 'other'>, Rule> = {
  planning: {
    keywords: [
      'plan', 'planning', 'planner', 'prd', 'spec', 'specification', 'roadmap', 'ticket', 'issue', 'backlog',
      'grill', 'grilling', 'interview', 'brainstorm', 'requirement', 'triage', 'wayfinder', 'architect',
      'architecture', 'questionnaire', 'decision', 'adr', 'retro', 'retrospective', 'prototype', 'hackathon',
      'kickoff', 'milestone', 'codebase design', 'deep module', 'seam',
    ],
    weak: ['scope', 'domain model', 'design question', 'assess', 'assessment'],
  },
  'code-review': {
    keywords: ['review', 'critic', 'critique', 'lint', 'linter', 'simplify', 'simplifier', 'refactor', 'code quality'],
    weak: ['quality', 'convention', 'maintainability', 'standard'],
  },
  debugging: {
    keywords: [
      'debug', 'diagnose', 'diagnosis', 'bug', 'troubleshoot', 'failure', 'crash',
      'regression', 'stack trace', 'root cause',
    ],
    weak: ['broken', 'error', 'failing', 'throwing', 'slow'],
  },
  testing: {
    keywords: ['test', 'tdd', 'e2e', 'coverage', 'playwright', 'vitest', 'jest', 'red green', 'qa', 'eval'],
    weak: ['verify', 'verification', 'verifier', 'validate', 'validation', 'validator', 'assert'],
  },
  writing: {
    keywords: [
      'doc', 'documentation', 'docx', 'writing', 'writer', 'readme', 'glossary', 'changelog', 'blog',
      'prose', 'pdf', 'pptx', 'slide', 'presentation', 'handoff', 'markdown', 'faq', 'report', 'document',
      'docstring', 'copywriting',
    ],
    weak: ['write', 'comment', 'explain'],
  },
  git: {
    keywords: [
      'git', 'commit', 'branch', 'pr', 'pull request', 'merge', 'rebase', 'worktree', 'cherry pick', 'diff',
      'gone',
    ],
    weak: ['push', 'github'],
  },
  deploy: {
    keywords: [
      'deploy', 'vercel', 'ci', 'cd', 'cicd', 'pipeline', 'infra', 'infrastructure', 'docker',
      'kubernetes', 'k8s', 'terraform', 'hosting', 'serverless', 'cdn', 'env', 'environment variable',
      'production', 'rollback', 'monitoring', 'observability', 'metric', 'cache', 'caching', 'aws', 'gcp',
      'cloud', 'container', 'sandbox', 'release', 'uptime', 'devops',
    ],
    weak: ['domain', 'edge', 'runtime', 'function'],
  },
  data: {
    keywords: [
      'database', 'db', 'sql', 'postgres', 'postgresql', 'mysql', 'sqlite', 'mongodb', 'neon', 'supabase',
      'redis', 'schema', 'storage', 'bucket', 's3', 'orm', 'prisma', 'drizzle', 'etl', 'csv', 'xlsx',
      'spreadsheet', 'query', 'warehouse', 'snowflake', 'bigquery',
    ],
    weak: ['data', 'migration', 'table', 'embedding'],
  },
  design: {
    keywords: [
      'ui', 'ux', 'frontend', 'css', 'tailwind', 'shadcn', 'figma', 'theme', 'theming', 'typography',
      'layout', 'visual', 'styling', 'accessibility', 'a11y', 'animation', 'icon', 'react', 'canvas',
      'design system', 'aesthetic', 'playground',
    ],
    weak: ['design', 'component', 'html', 'page', 'widget'],
  },
  research: {
    keywords: [
      'research', 'investigate', 'investigation', 'explore', 'explorer', 'literature', 'survey', 'primary source',
      'compare', 'comparison', 'scout',
    ],
    weak: ['learn', 'search'],
  },
  security: {
    keywords: [
      'security', 'secure', 'vulnerability', 'cve', 'cwe', 'owasp', 'auth', 'authentication', 'authorization',
      'oauth', 'sso', 'login', 'secret', 'credential', 'firewall', 'ddos', 'waf', 'redact', 'redactor',
      'injection', 'xss', 'csrf', 'encryption', 'kms', 'allowlist', 'permission', 'pentest', 'threat',
      'security audit', 'harden',
    ],
    weak: ['access', 'token', 'password', 'policy'],
  },
  tooling: {
    keywords: [
      'onboard', 'onboarding', 'plugin',
      'hook', 'hookify', 'mcp', 'mcpb', 'claude md', 'cli', 'settings', 'automation', 'scaffold', 'bootstrap',
      'tunnel', 'statusline', 'keybinding', 'terminal', 'shell', 'tmux', 'wizard', 'dotfiles', 'bundler', 'turbopack', 'webpack', 'vite',
      'routine', 'scheduled task',
    ],
    name: ['skill', 'agent', 'command', 'subagent', 'creator'],
    weak: ['setup', 'set up', 'configure', 'config', 'install', 'tool', 'memory', 'browser'],
  },
};

/**
 * When scores tie, the earlier category wins: specific purposes before
 * broad ones, so `pr-review-toolkit` is Code review, not Git & PRs.
 */
const TIE_ORDER: CategoryId[] = [
  'security', 'code-review', 'debugging', 'testing', 'planning', 'data', 'design', 'research', 'git', 'writing',
  'deploy', 'tooling',
];

/**
 * Words that cancel a keyword in context: "type design" and "codebase
 * design" are about code, not UI; "issue tracker" is a planning tool, not
 * evidence about the item's own purpose.
 */
const IGNORED_PHRASES = [
  'type design', 'api design', 'system design', 'module design', 'design a plan', 'plan or design', 'issue tracker',
  'best practice',
];

/** Inflections a keyword may carry: `deploy` → `deploys`, `deployment`, ... */
const SUFFIXES = new Set([
  '', 's', 'es', 'ed', 'ing', 'er', 'ers', 'ment', 'ments', 'ation', 'ations', 'ion', 'ions', 'or', 'ors',
  'ity', 'ities', 'able', 'ning', 'ging', 'ged', 'ger', 'ted', 'ting', 'ly',
]);

const SHORT_SUFFIXES = ['s', 'es', 'ed', 'ing', 'er', 'ers', 'able'];

/** Namespace words that say nothing about purpose. */
const NAMESPACE_NOISE = new Set(['skills', 'skill', 'commands', 'command', 'agents', 'agent', 'toolkit', 'kit', 'official', 'tools', 'dev']);

/** Splits text into lowercase word tokens: on punctuation, spaces, and camelCase humps. */
export function tokenize(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function tokenMatches(token: string, keyword: string): boolean {
  if (token === keyword) return true;
  // Short keywords (`pr`, `ci`, `ui`, `db`) only match themselves or a plural.
  if (keyword.length <= 3) return token === `${keyword}s`;
  // Four-letter ones (`auth`, `test`, `hook`) take only the common endings, so `auth` isn't `author`.
  if (keyword.length === 4) return SHORT_SUFFIXES.some((suffix) => token === keyword + suffix);
  for (const base of keyword.endsWith('e') ? [keyword, keyword.slice(0, -1)] : [keyword]) {
    if (token.startsWith(base) && SUFFIXES.has(token.slice(base.length))) return true;
  }
  return false;
}

/** Whether `phrase` (one or more words) occurs in `tokens`, as a run of whole tokens. */
function findPhrase(tokens: readonly string[], phrase: string[]): number[] {
  const hits: number[] = [];
  for (let i = 0; i + phrase.length <= tokens.length; i++) {
    if (phrase.every((word, j) => tokenMatches(tokens[i + j]!, word))) hits.push(i);
  }
  return hits;
}

/** Tokens with every ignored phrase blanked out, so its words can't match. */
function withoutIgnored(tokens: string[]): string[] {
  const out = [...tokens];
  for (const phrase of IGNORED_PHRASES) {
    const words = phrase.split(' ');
    for (const at of findPhrase(tokens, words)) for (let j = 0; j < words.length; j++) out[at + j] = '';
  }
  return out;
}

const WEIGHT = { name: 4, namespace: 2, description: 1 } as const;
/** One field can't outvote a name: a long description adds at most this much per category. */
const DESCRIPTION_CAP = 3;
/** A guess scoring below this defers to the marketplace category, or "Other". */
const CONFIDENT = 2;

type Field = keyof typeof WEIGHT;

/**
 * A field's score for one category: each keyword counts once, however often
 * it appears, and each word counts toward at most one keyword (so `docs`
 * isn't both `doc` and `docs`).
 */
function scoreField(tokens: string[], field: Field, rule: Rule): number {
  let score = 0;
  const used = new Set<number>();
  const entries: [string, number][] = [
    ...rule.keywords.map((k): [string, number] => [k, 1]),
    ...(rule.weak ?? []).map((k): [string, number] => [k, 0.5]),
    ...(field === 'description' ? [] : (rule.name ?? []).map((k): [string, number] => [k, 0.5])),
  ];
  for (const [keyword, weight] of entries) {
    const words = keyword.split(' ');
    const at = findPhrase(tokens, words).find((start) => words.every((_, j) => !used.has(start + j)));
    if (at === undefined) continue;
    words.forEach((_, j) => used.add(at + j));
    score += weight;
  }
  return field === 'description' ? Math.min(score, DESCRIPTION_CAP) : score * WEIGHT[field];
}

/** The text the keyword rules read: the item's name split into namespace and local name, plus its description. */
function fieldsOf(item: Pick<CatalogItem, 'invocationName' | 'displayName' | 'description'>): Record<Field, string[]> {
  const colon = item.invocationName.lastIndexOf(':');
  const namespace = colon > 0 ? tokenize(item.invocationName.slice(0, colon)).filter((t) => !NAMESPACE_NOISE.has(t)) : [];
  const local = colon > 0 ? item.invocationName.slice(colon + 1) : item.invocationName;
  // A word that is also the namespace (`neon:neon-auth`) counts once, as the namespace.
  const name = [...new Set([...tokenize(local), ...tokenize(item.displayName)])].filter((t) => !namespace.includes(t));
  return {
    name: withoutIgnored(name),
    namespace: withoutIgnored(namespace),
    description: withoutIgnored(tokenize(item.description)),
  };
}

export interface Guess {
  category: CategoryId;
  /** The winning score; 0 when nothing matched. */
  score: number;
}

/** The keyword rules' best category and its score. Scores below `CONFIDENT` are weak guesses. */
export function keywordGuess(item: Pick<CatalogItem, 'invocationName' | 'displayName' | 'description'>): Guess {
  const fields = fieldsOf(item);
  let best: Guess = { category: OTHER, score: 0 };
  for (const category of TIE_ORDER) {
    const rule = RULES[category as Exclude<CategoryId, 'other'>];
    const score =
      scoreField(fields.name, 'name', rule) +
      scoreField(fields.namespace, 'namespace', rule) +
      scoreField(fields.description, 'description', rule);
    if (score > best.score) best = { category, score };
  }
  return best;
}

/**
 * The automatic category: the keyword guess when it's confident (a name
 * match, or at least two description matches), else the plugin's
 * marketplace category when it maps cleanly, else "Other". One stray word in
 * a description isn't enough to file an item.
 */
export function guessCategory(
  item: Pick<CatalogItem, 'invocationName' | 'displayName' | 'description'>,
  marketplaceCategory?: string,
): CategoryId {
  const guess = keywordGuess(item);
  if (guess.score >= CONFIDENT) return guess.category;
  return fromMarketplaceCategory(marketplaceCategory) ?? OTHER;
}

// ---- Precedence ------------------------------------------------------------

export interface CategorizeOptions {
  /** Manual overrides from the state file, keyed by item ID. */
  overrides?: Readonly<Record<string, string>>;
  /** The item's plugin's category in its marketplace manifest, if any. */
  marketplaceCategory?: string;
}

export interface Categorized {
  category: CategoryId;
  source: CategorySource;
  /** Problems to show on the item, e.g. an unknown frontmatter category. */
  warnings: string[];
}

export type CategorizableItem = Pick<CatalogItem, 'id' | 'invocationName' | 'displayName' | 'description' | 'frontmatter'>;

/** An item's category and where it came from. See the module comment for precedence. */
export function categorize(item: CategorizableItem, { overrides = {}, marketplaceCategory }: CategorizeOptions = {}): Categorized {
  const override = overrideFor(overrides, item.id);
  if (override) return { category: override, source: 'override', warnings: [] };

  const warnings: string[] = [];
  const written = item.frontmatter.category;
  if (written !== undefined && written !== null && written !== '') {
    const parsed = parseCategory(written);
    if (parsed) return { category: parsed, source: 'frontmatter', warnings };
    warnings.push(
      `Unknown category ${JSON.stringify(written)} in frontmatter; using the automatic one. ` +
        `Expected one of: ${CATEGORIES.map((c) => c.label).join(', ')}.`,
    );
  }
  return { category: guessCategory(item, marketplaceCategory), source: 'auto', warnings };
}

/**
 * A team marketplace plugin's items change ID when it is installed
 * (`skill:team/p:x` ↔ `skill:plugin/p:x`). This is the other one, if any.
 */
export function counterpartId(id: string): string | undefined {
  const match = /^([a-z]+):(team|plugin)\/(.+)$/.exec(id);
  if (!match) return undefined;
  const [, type, scope, rest] = match;
  return `${type}:${scope === 'team' ? 'plugin' : 'team'}/${rest}`;
}

/**
 * The override for an item: saved under its ID, or under its team↔plugin
 * counterpart's, so an override survives installing or uninstalling the
 * plugin. Overrides naming an unknown category are ignored.
 */
export function overrideFor(overrides: Readonly<Record<string, string>>, id: string): CategoryId | undefined {
  const own = overrides[id];
  if (isCategoryId(own)) return own;
  const other = counterpartId(id);
  const carried = other ? overrides[other] : undefined;
  return isCategoryId(carried) ? carried : undefined;
}
