// Reading Harness Toolkit's favorites out of its state file, and picking one.
// Pure functions: no `$`, so the tests can call them directly.

/** The parts of a favorite's snapshot this mod reads (see src/core/state/types.ts). */
export type Pick = {
  /** 1-based position across all sections, as `/fav` lists it. */
  n: number;
  type: 'skill' | 'command' | 'agent';
  displayName: string;
  invocationName: string;
  description: string;
  /** What you type to use it: `/name` or `@agent-name`. */
  trigger: string;
};

export type Section = { name: string; picks: Pick[] };

export type Favorites = {
  sections: Section[];
  /** Every pick, in list order. */
  picks: Pick[];
  /** Favorited workflows: they are recipes, with no trigger to run. */
  workflows: string[];
};

/**
 * Where the state file lives, the same way harness-toolkit finds it:
 * `$HARNESS_TOOLKIT_STATE`, else `$XDG_CONFIG_HOME/harness-toolkit/state.json`,
 * else `~/.config/harness-toolkit/state.json`.
 */
export function statePath(env: {
  HARNESS_TOOLKIT_STATE?: string;
  XDG_CONFIG_HOME?: string;
  HOME?: string;
}): string | undefined {
  if (env.HARNESS_TOOLKIT_STATE) return env.HARNESS_TOOLKIT_STATE;
  if (env.XDG_CONFIG_HOME) return `${env.XDG_CONFIG_HOME}/harness-toolkit/state.json`;
  if (env.HOME) return `${env.HOME}/.config/harness-toolkit/state.json`;
  return undefined;
}

export function triggerFor(type: Pick['type'], invocationName: string): string {
  return type === 'agent' ? `@agent-${invocationName}` : `/${invocationName}`;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Reads the favorites from the state file's text, in dashboard order:
 * sections hold the order, `favorites[id].snapshot` holds what the item is.
 * Throws on text that isn't JSON; tolerates anything else it doesn't expect.
 */
export function parseFavorites(text: string): Favorites {
  const raw: unknown = JSON.parse(text);
  const state = isObject(raw) ? raw : {};
  const favorites = isObject(state.favorites) ? state.favorites : {};
  const sections = Array.isArray(state.sections) ? state.sections : [];

  const out: Favorites = { sections: [], picks: [], workflows: [] };
  for (const section of sections) {
    if (!isObject(section) || !Array.isArray(section.itemIds)) continue;
    const picks: Pick[] = [];
    for (const id of section.itemIds) {
      const fav = typeof id === 'string' ? favorites[id] : undefined;
      const snap = isObject(fav) && isObject(fav.snapshot) ? fav.snapshot : undefined;
      if (!snap) continue;
      const type = snap.type;
      const invocationName = str(snap.invocationName);
      const displayName = str(snap.displayName) || invocationName;
      if (type === 'workflow') {
        out.workflows.push(displayName);
        continue;
      }
      if ((type !== 'skill' && type !== 'command' && type !== 'agent') || !invocationName) continue;
      const pick: Pick = {
        n: out.picks.length + 1,
        type,
        displayName,
        invocationName,
        description: str(snap.description),
        trigger: triggerFor(type, invocationName),
      };
      picks.push(pick);
      out.picks.push(pick);
    }
    if (picks.length > 0) out.sections.push({ name: str(section.name) || 'Favorites', picks });
  }
  return out;
}

/**
 * Finds the favorite a query names: its number in the list, its trigger
 * (`/name`, `@agent-name`), its invocation or display name (any case), or
 * failing those a prefix of a name that only one favorite starts with.
 */
export function findPick(picks: readonly Pick[], query: string): Pick | undefined {
  const q = query.trim();
  if (!q) return undefined;
  if (/^\d+$/.test(q)) return picks[Number(q) - 1];

  const lower = q.toLowerCase();
  const bare = lower.replace(/^@agent-/, '').replace(/^[/@]/, '');
  const exact = picks.find(
    p =>
      p.trigger.toLowerCase() === lower ||
      p.invocationName.toLowerCase() === bare ||
      p.displayName.toLowerCase() === lower,
  );
  if (exact) return exact;

  // A bare name matches a plugin item's part after the `:` too.
  const tail = (p: Pick) => p.invocationName.toLowerCase().split(':').pop() ?? '';
  const byTail = picks.filter(p => tail(p) === bare);
  if (byTail.length === 1) return byTail[0];

  const byPrefix = picks.filter(
    p => p.invocationName.toLowerCase().startsWith(bare) || tail(p).startsWith(bare),
  );
  return byPrefix.length === 1 ? byPrefix[0] : undefined;
}

/** Favorites whose names start with (or contain) what's typed, for the typeahead. */
export function suggest(picks: readonly Pick[], typed: string): Pick[] {
  const t = typed.toLowerCase().replace(/^@agent-/, '').replace(/^[/@]/, '');
  if (/^\d+$/.test(t)) {
    const p = picks[Number(t) - 1];
    return p ? [p] : [];
  }
  const starts = picks.filter(
    p => p.invocationName.toLowerCase().startsWith(t) || p.displayName.toLowerCase().startsWith(t),
  );
  const contains = picks.filter(
    p => !starts.includes(p) && (p.invocationName.toLowerCase().includes(t) || p.displayName.toLowerCase().includes(t)),
  );
  return [...starts, ...contains];
}

const oneLine = (s: string, max: number) => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** The numbered list `/fav` prints with no arguments. */
export function formatList(favs: Favorites, command: string): string {
  if (favs.picks.length === 0) {
    const lines = ['No favorites yet. Star skills, commands or agents in the Harness Toolkit dashboard and they show up here.'];
    if (favs.workflows.length > 0) {
      lines.push(`(${favs.workflows.length} favorited workflow${favs.workflows.length === 1 ? '' : 's'} not listed: workflows have no command to run.)`);
    }
    return lines.join('\n');
  }
  const width = String(favs.picks.length).length;
  const lines: string[] = [];
  for (const section of favs.sections) {
    if (lines.length > 0) lines.push('');
    lines.push(section.name);
    for (const p of section.picks) {
      const desc = p.description ? `  ${oneLine(p.description, 70)}` : '';
      lines.push(`  ${String(p.n).padStart(width)}. ${p.trigger}${desc}`);
    }
  }
  lines.push('');
  lines.push(`/${command} <number or name> puts it in the prompt box. Add arguments after it to run it right away.`);
  if (favs.workflows.length > 0) {
    lines.push(`(${favs.workflows.length} favorited workflow${favs.workflows.length === 1 ? '' : 's'} not listed: workflows have no command to run.)`);
  }
  return lines.join('\n');
}

/** Splits `/fav` arguments into the favorite's name and what to pass it. */
export function splitArgs(args: string): { query: string; rest: string } {
  const trimmed = args.trim();
  const space = trimmed.search(/\s/);
  if (space === -1) return { query: trimmed, rest: '' };
  return { query: trimmed.slice(0, space), rest: trimmed.slice(space).trim() };
}
