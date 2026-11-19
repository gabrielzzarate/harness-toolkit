import { describe, expect, it } from 'vitest';
import {
  CATEGORIES,
  categorize,
  categoryLabel,
  counterpartId,
  fromMarketplaceCategory,
  guessCategory,
  overrideFor,
  parseCategory,
  tokenize,
  type CategoryId,
} from './categories.js';

/** An item as the Categorizer sees it: `plugin:name` or a bare name, plus a description. */
function item(invocationName: string, description = '', frontmatter: Record<string, unknown> = {}) {
  const local = invocationName.split(':').pop()!;
  const scope = invocationName.includes(':') ? 'plugin' : 'user';
  return { id: `skill:${scope}/${invocationName}`, invocationName, displayName: local, description, frontmatter };
}

describe('the category list', () => {
  it('has the 13 task categories in display order, Other last', () => {
    expect(CATEGORIES.map((c) => c.label)).toEqual([
      'Planning',
      'Code review',
      'Debugging',
      'Testing',
      'Writing & docs',
      'Git & PRs',
      'Deploy & infra',
      'Data & databases',
      'Design & UI',
      'Research',
      'Security',
      'Tooling & setup',
      'Other',
    ]);
    expect(new Set(CATEGORIES.map((c) => c.id)).size).toBe(13);
  });

  it('labels IDs, showing unknown ones as Other', () => {
    expect(categoryLabel('git')).toBe('Git & PRs');
    expect(categoryLabel('nope')).toBe('Other');
    expect(categoryLabel(undefined)).toBe('Other');
  });
});

describe('tokenize', () => {
  it('splits on punctuation, spaces, and camelCase humps', () => {
    expect(tokenize('mattpocock-skills:to_prd')).toEqual(['mattpocock', 'skills', 'to', 'prd']);
    expect(tokenize('codeReview  Next.js')).toEqual(['code', 'review', 'next', 'js']);
    expect(tokenize('HTMLReport')).toEqual(['html', 'report']);
  });
});

/**
 * Real names and descriptions from ~/.claude skills and the vercel,
 * mattpocock-skills, neon, anthropic-skills, and claude-plugins-official
 * plugins (descriptions shortened), with the category a person would pick.
 */
const REAL_WORLD: [name: string, description: string, expected: CategoryId][] = [
  // Planning
  ['grill-me', 'Interview the user relentlessly about a plan or design until reaching shared understanding, resolving each branch of the decision tree.', 'planning'],
  ['mattpocock-skills:grill-me', 'A relentless interview to sharpen a plan or design.', 'planning'],
  ['mattpocock-skills:grill-with-docs', "A relentless interview to sharpen a plan or design, which also creates docs (ADR's and glossary) as we go.", 'planning'],
  ['to-prd', 'Turn the current conversation context into a PRD and publish it to the project issue tracker.', 'planning'],
  ['to-issues', 'Break a plan, spec, or PRD into independently-grabbable issues on the project issue tracker using tracer-bullet vertical slices.', 'planning'],
  ['mattpocock-skills:to-spec', "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just synthesis of what you've already discussed.", 'planning'],
  ['mattpocock-skills:to-tickets', 'Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, published to the configured tracker.', 'planning'],
  ['mattpocock-skills:triage', 'Move issues and external PRs through a state machine of triage roles, categorise, verify, grill if needed, and write agent-ready briefs.', 'planning'],
  ['mattpocock-skills:wayfinder', 'Plan a huge chunk of work (more than one agent session can hold) as a shared map of decision tickets on your issue tracker.', 'planning'],
  ['mattpocock-skills:codebase-design', "Shared vocabulary for designing deep modules. Use when the user wants to design or improve a module's interface, find deepening opportunities, decide where a seam goes.", 'planning'],
  ['feature-dev:code-architect', 'Designs feature architectures by analyzing existing codebase patterns and conventions, then providing comprehensive implementation blueprints.', 'planning'],
  // Code review
  ['mattpocock-skills:code-review', "Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards (does the code follow this repo's documented coding standards?) and Spec.", 'code-review'],
  ['code-review:code-review', 'Code review a pull request', 'code-review'],
  ['pr-review-toolkit:review-pr', 'Comprehensive PR review using specialized agents', 'code-review'],
  ['feature-dev:code-reviewer', 'Reviews code for bugs, logic errors, security vulnerabilities, code quality issues, and adherence to project conventions.', 'code-review'],
  ['code-simplifier:code-simplifier', 'Simplifies and refines code for clarity, consistency, and maintainability while preserving all functionality.', 'code-review'],
  ['pr-review-toolkit:type-design-analyzer', 'Use this agent when you need expert analysis of type design in your codebase.', 'code-review'],
  // Debugging
  ['mattpocock-skills:diagnosing-bugs', 'Diagnosis loop for hard bugs and performance regressions. Use when the user says "diagnose"/"debug this", or reports something broken/throwing/failing/slow.', 'debugging'],
  // Testing
  ['mattpocock-skills:tdd', 'Test-driven development. Use when the user wants to build features or fix bugs test-first, mentions "red-green-refactor", or wants integration tests.', 'testing'],
  ['pr-review-toolkit:pr-test-analyzer', 'Use this agent when you need to review a pull request for test coverage quality and completeness.', 'testing'],
  ['code-modernization:test-engineer', 'Writes characterization, contract, and equivalence tests that pin down legacy behavior so transformation can be proven correct.', 'testing'],
  // Writing & docs
  ['mattpocock-skills:writing-for-agents', 'Writing documents for agents. Use when creating or editing skills, or modifying AGENTS.md or CLAUDE.md.', 'writing'],
  ['mattpocock-skills:handoff', 'Compact the current conversation into a handoff document for another agent to pick up.', 'writing'],
  ['anthropic-skills:docx', 'Use this skill whenever the user wants to create, read, edit, or manipulate Word documents (.docx).', 'writing'],
  ['anthropic-skills:pdf', 'Use this skill whenever the user wants to do anything with PDF files.', 'writing'],
  // Git & PRs
  ['commit-commands:commit', 'Create a git commit', 'git'],
  ['commit-commands:commit-push-pr', 'Commit, push, and open a PR', 'git'],
  ['commit-commands:clean_gone', 'Cleans up all git branches marked as [gone], including removing associated worktrees.', 'git'],
  ['mattpocock-skills:pr', 'Use when writing a PR body.', 'git'],
  // Deploy & infra
  ['vercel:deploy', 'Deploy the current project to Vercel. Pass "prod" or "production" as argument to deploy to production.', 'deploy'],
  ['vercel:env', 'Manage Vercel environment variables. Commands include list, pull, add, remove, and diff.', 'deploy'],
  ['vercel:deployments-cicd', 'Vercel deployment and CI/CD expert guidance. Use when deploying, promoting, rolling back, inspecting deployments.', 'deploy'],
  ['vercel:cdn-caching', 'Debug Vercel CDN caching — cache hit rate, stale content, revalidation behavior, ISR + PPR.', 'deploy'],
  ['vercel:nextjs', 'Next.js App Router expert guidance. Use when building, debugging, or architecting Next.js applications — routing, Server Components, Server Actions.', 'deploy'],
  // Data & databases
  ['neon:neon-postgres', 'Guides and best practices for working with Lakebase Postgres on Neon: connections, pooled vs direct, schema migrations, branching.', 'data'],
  ['neon:neon', 'Overview of Neon, a complete set of cloud backend primitives around Lakebase Postgres: Auth, Object Storage, Functions.', 'data'],
  ['vercel:vercel-storage', 'Vercel storage expert guidance — Blob, Global Config, and Marketplace storage (Neon Postgres, Upstash Redis).', 'data'],
  ['anthropic-skills:xlsx', 'Use this skill any time a spreadsheet file is the primary input or output.', 'data'],
  // Design & UI
  ['vercel:shadcn', 'shadcn/ui expert guidance — CLI, component installation, composition patterns, custom registries, theming, Tailwind CSS integration.', 'design'],
  ['frontend-design:frontend-design', 'Guidance for distinctive, intentional visual design when building new UI or reshaping an existing one.', 'design'],
  // Research
  ['mattpocock-skills:research', 'Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo.', 'research'],
  ['anthropic-skills:deep-research', "Use this skill when the user's prompt requires researching a topic across multiple sources, comparing options or alternatives.", 'research'],
  ['feature-dev:code-explorer', 'Deeply analyzes existing codebase features by tracing execution paths, mapping architecture layers.', 'research'],
  // Security
  ['claude-security:claude-security', 'Claude Security: scan the codebase, scan changes, or suggest patches.', 'security'],
  ['neon:neon-auth', 'Add authentication to a new app. Use for "add auth", "add login", Neon Auth (Managed Better Auth), sign-up, sign-in, password reset.', 'security'],
  ['vercel:auth', 'Authentication integration guidance — Clerk, Descope, and Auth0 setup for Next.js applications.', 'security'],
  ['vercel:vercel-firewall', 'Vercel Firewall expert guidance — automatic DDoS mitigation, the Vercel WAF (custom rules, IP blocking, managed rulesets, rate limiting).', 'security'],
  ['code-modernization:security-auditor', 'Adversarial security reviewer — OWASP Top 10, CWE, dependency CVEs, secrets, injection.', 'security'],
  // Tooling & setup
  ['setup-matt-pocock-skills', 'Configure this repo for the engineering skills: set up its issue tracker, triage label vocabulary, and domain doc layout.', 'tooling'],
  ['plugin-dev:hook-development', 'This skill should be used when the user asks to "create a hook", "add a PreToolUse/PostToolUse/Stop hook".', 'tooling'],
  ['mcp-server-dev:build-mcp-server', 'This skill should be used when the user asks to "build an MCP server", "create an MCP".', 'tooling'],
  ['skill-creator:skill-creator', 'Create new skills, modify and improve existing skills, and measure skill performance. Use when users want to run evals to test a skill.', 'tooling'],
  ['claude-md-management:revise-claude-md', 'Update CLAUDE.md with learnings from this session', 'tooling'],
  ['rex', 'Use the rex CLI to manage Rex sessions, open tabs, arrange panes, run commands, inspect terminal output.', 'tooling'],
  ['vercel:turbopack', 'Turbopack expert guidance. Use when configuring the Next.js bundler, optimizing HMR, debugging build issues.', 'tooling'],
  // Other: nothing in the list fits
  ['my-context', 'Load my personal context from my Obsidian vault.', 'other'],
  ['ralph-loop:ralph-loop', 'Start Ralph Loop in current session', 'other'],
  ['vault-log', '', 'other'],
  ['math-proof:solo', 'Work on one hard mathematics problem in this session yourself, with no sub-agents.', 'other'],
];

describe('keyword rules on real-world items', () => {
  it.each(REAL_WORLD)('%s → %s', (name, description, expected) => {
    expect(guessCategory(item(name, description))).toBe(expected);
  });
});

describe('keyword rules', () => {
  it('weights a name match above description matches', () => {
    // Three Git words in the description, but the name says review.
    expect(guessCategory(item('reviewer', 'Looks at a commit, a branch, or a merge.'))).toBe('code-review');
  });

  it('matches inflections: deploy → deployment, review → reviewer, debug → debugging', () => {
    expect(guessCategory(item('deployments'))).toBe('deploy');
    expect(guessCategory(item('second-opinion-reviewer'))).toBe('code-review');
    expect(guessCategory(item('debugging-helper'))).toBe('debugging');
  });

  it('counts a repeated description word once: still one stray word', () => {
    expect(guessCategory(item('ship', 'Deployments made easy. Watches deployment status.'))).toBe('other');
  });

  it('matches whole words only: PPR is not a PR, author is not auth, latest is not a test', () => {
    expect(guessCategory(item('x', 'Explains PPR and partial prerendering.'))).toBe('other');
    expect(guessCategory(item('x', 'Credits the author and the authors.'))).toBe('other');
    expect(guessCategory(item('x', 'Fetches the latest and greatest.'))).toBe('other');
  });

  it("doesn't read an issue tracker or the Next.js App Router as Git", () => {
    expect(guessCategory(item('to-issues', 'Publishes issues to the issue tracker, with a branch per issue.'))).toBe('planning');
    expect(guessCategory(item('router-help', 'Next.js App Router guidance: layouts and routing.'))).toBe('other');
  });

  it('reads "type design" and "API design" as code, not UI', () => {
    expect(guessCategory(item('x', 'Analyzes type design and API design.'))).not.toBe('design');
  });

  it('needs more than one stray description word to file an item', () => {
    expect(guessCategory(item('notes', 'Keeps notes about a database.'))).toBe('other');
    expect(guessCategory(item('notes', 'Keeps notes in a Postgres database.'))).toBe('data');
  });

  it('breaks ties toward the more specific purpose', () => {
    // One Git word and one Code review word in the namespace.
    expect(guessCategory(item('pr-review-toolkit:helper'))).toBe('code-review');
  });
});

describe('marketplace category fallback', () => {
  it('maps the categories that fit cleanly', () => {
    expect(fromMarketplaceCategory('security')).toBe('security');
    expect(fromMarketplaceCategory('database')).toBe('data');
    expect(fromMarketplaceCategory('deployment')).toBe('deploy');
    expect(fromMarketplaceCategory('monitoring')).toBe('deploy');
    expect(fromMarketplaceCategory('Design')).toBe('design');
    expect(fromMarketplaceCategory('testing')).toBe('testing');
  });

  it("doesn't map broad ones", () => {
    expect(fromMarketplaceCategory('development')).toBeUndefined();
    expect(fromMarketplaceCategory('productivity')).toBeUndefined();
    expect(fromMarketplaceCategory('math')).toBeUndefined();
    expect(fromMarketplaceCategory(undefined)).toBeUndefined();
  });

  it('is used when the keywords have nothing confident to say', () => {
    expect(guessCategory(item('acme:gizmo', 'Does things.'), 'monitoring')).toBe('deploy');
    expect(guessCategory(item('acme:gizmo', 'Does things.'), 'development')).toBe('other');
  });

  it('loses to a confident keyword guess', () => {
    expect(guessCategory(item('vercel:shadcn', 'shadcn/ui components and theming.'), 'deployment')).toBe('design');
  });
});

describe('frontmatter category', () => {
  it('accepts the ID or the label, in any case', () => {
    expect(parseCategory('deploy')).toBe('deploy');
    expect(parseCategory('Deploy & infra')).toBe('deploy');
    expect(parseCategory('  code REVIEW ')).toBe('code-review');
    expect(parseCategory('CODE-REVIEW')).toBe('code-review');
    expect(parseCategory('shipping')).toBeUndefined();
    expect(parseCategory(3)).toBeUndefined();
  });

  it('wins over the automatic guess', () => {
    const result = categorize(item('grill-me', 'Interview about a plan.', { category: 'Research' }));
    expect(result).toEqual({ category: 'research', source: 'frontmatter', warnings: [] });
  });

  it('falls back to the automatic guess with a warning when unknown', () => {
    const result = categorize(item('grill-me', 'Interview about a plan.', { category: 'Brainstorming' }));
    expect(result.category).toBe('planning');
    expect(result.source).toBe('auto');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('"Brainstorming"');
  });

  it('warns about a non-string value too, but ignores an empty one', () => {
    expect(categorize(item('x', '', { category: ['a'] })).warnings).toHaveLength(1);
    expect(categorize(item('x', '', { category: '' })).warnings).toEqual([]);
  });
});

describe('precedence', () => {
  const tdd = item('mattpocock-skills:tdd', 'Test-driven development.', { category: 'writing' });

  it('override > frontmatter > auto', () => {
    expect(categorize(tdd, { overrides: { [tdd.id]: 'debugging' } })).toEqual({
      category: 'debugging',
      source: 'override',
      warnings: [],
    });
    expect(categorize(tdd).category).toBe('writing');
    expect(categorize({ ...tdd, frontmatter: {} })).toEqual({ category: 'testing', source: 'auto', warnings: [] });
  });

  it("an override skips the frontmatter check, so a bad value doesn't warn", () => {
    const bad = item('x', '', { category: 'nope' });
    expect(categorize(bad, { overrides: { [bad.id]: 'git' } }).warnings).toEqual([]);
  });

  it('ignores overrides naming an unknown category', () => {
    expect(categorize({ ...tdd, frontmatter: {} }, { overrides: { [tdd.id]: 'bogus' } }).source).toBe('auto');
  });
});

describe('overrides across team↔plugin ID changes', () => {
  it('pairs team and plugin IDs', () => {
    expect(counterpartId('skill:team/acme:lint')).toBe('skill:plugin/acme:lint');
    expect(counterpartId('agent:plugin/acme:bot')).toBe('agent:team/acme:bot');
    expect(counterpartId('skill:user/grill-me')).toBeUndefined();
  });

  it("finds an override saved under the item's other ID", () => {
    expect(overrideFor({ 'skill:team/acme:lint': 'testing' }, 'skill:plugin/acme:lint')).toBe('testing');
    expect(overrideFor({ 'skill:plugin/acme:lint': 'testing' }, 'skill:team/acme:lint')).toBe('testing');
  });

  it("prefers the item's own ID", () => {
    const overrides = { 'skill:team/acme:lint': 'testing', 'skill:plugin/acme:lint': 'git' };
    expect(overrideFor(overrides, 'skill:plugin/acme:lint')).toBe('git');
  });
});
