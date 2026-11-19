# harness-toolkit

A local command-center companion app for Claude Code. It catalogs the skills, slash commands, agents, and workflows available to you, and lets you pin favorites into a dashboard you use while you work.

> Status: early. It currently lists your user-level skills. See the PRD (issue #1) for the full design.

## At a glance

- **Local web app**: run `npx github:gabrielzzarate/harness-toolkit` to start a localhost server and a browser UI (Vite + React + TypeScript, Hono).
- **Catalog**: scans `~/.claude`, installed plugins, and the `.claude/` folders of projects you've used, plus one team plugin marketplace with a `workflows/` folder.
- **Dashboard**: favorites in sections you name, with copy-ready trigger syntax. Reference only in v1.
- **Search**: a compact catalog list grouped by task category, with filters, plus a ⌘K palette.
- **Usage stats**: read from `~/.claude/history.jsonl`. They stay on your machine.
- **State**: `~/.config/harness-toolkit/state.json`.

## Running it

```sh
npx github:gabrielzzarate/harness-toolkit
```

From a clone, `npm start` builds on first run, then serves on `http://127.0.0.1:4317` (or the next free port) and opens your browser.

| Flag / env | Effect |
| --- | --- |
| `--port <n>` / `HARNESS_TOOLKIT_PORT` | Preferred port |
| `--no-open` | Don't open the browser |
| `CLAUDE_CONFIG_DIR` | Claude config dir to scan (default `~/.claude`) |
| `HARNESS_TOOLKIT_STATE` | State file path (default `$XDG_CONFIG_HOME/harness-toolkit/state.json`, falling back to `~/.config/...`) |

## Categories

The catalog groups items by what they're for: Planning, Code review, Debugging, Testing, Writing & docs, Git & PRs, Deploy & infra, Data & databases, Design & UI, Research, Security, Tooling & setup, and Other. Each item's category comes from, in order:

1. the category you picked on its detail page (saved in the state file; "Reset" undoes it);
2. a `category:` field in its frontmatter, the ID or the label in any case (`category: Code review` or `category: code-review`); an unknown value shows a warning and is ignored;
3. a guess from keywords in its name and description, then its plugin's marketplace category where that maps cleanly (`security`, `database`, `deployment`, `monitoring`, `design`, `testing`), else Other.

## Team workflows

A workflow is a recipe that chains several skills, commands, and agents. Team workflows live in your team marketplace repo, in a `workflows/` folder at its root, one markdown file per workflow:

```
your-team-marketplace/
├── .claude-plugin/marketplace.json
├── plugins/…
└── workflows/
    ├── plan-to-issues.md
    └── ship-a-fix.md
```

harness-toolkit reads them from Claude Code's local copy of the marketplace, so teammates see a new workflow after `/plugin marketplace update <name>`. Each file becomes the catalog item `workflow:team/<file name without .md>`. A `README.md` in the folder is ignored, as are non-markdown files.

```markdown
---
title: Plan to issues
description: Turn a rough idea into a PRD and grabbable issues.
steps:
  - use: /grill-me
    notes: Stress-test the idea first. Keep going until the open questions are gone.
  - use: /to-prd
  - use: "@agent-reviewer"
    notes: Ask for a review of the PRD before splitting it up.
  - /to-issues
---

Use this when an idea is still fuzzy and you want it on the tracker as
independently grabbable issues by the end of the session.
```

| Field | Required | Meaning |
| --- | --- | --- |
| `title` | yes | Shown as the workflow's name. Falls back to the file name. |
| `description` | no | One line, shown on cards and in search. |
| `steps` | yes | The ordered steps. Each is `{ use, notes }`, or just the `use` reference as a string. |
| `steps[].use` | yes | The item the step uses (see below). |
| `steps[].notes` | no | Markdown shown under the step: what to do, what to pass, what to look for. |
| body | no | Markdown after the frontmatter: when and why to use the workflow. |

**Step references.** Write what you'd type in Claude Code, so the same file works for every teammate whatever they have installed:

- `/name` for a skill or command: a user item, a plugin item, or a team marketplace item (`/to-prd`). Anything after the name, like arguments, is kept in the copy button's text but ignored for matching.
- `/plugin:name` for one plugin's item exactly (`/mattpocock-skills:grilling`).
- `@agent-name` for an agent. Quote it in YAML: `"@agent-reviewer"`.
- A full catalog item ID when you need to be precise (`skill:plugin/mattpocock-skills:grilling`). A plugin or team ID matches the same item whether or not it's installed.

Names resolve the way Claude Code does (a user item beats a plugin item of the same name; a bare name two plugins share needs its `plugin:` prefix). A step is **available** when it resolves to something you have installed, **not installed** when only your team marketplace has it (the step shows the install command), and **not found** when nothing matches. Problems in a file (malformed frontmatter, a step without `use`) show as warnings on its detail page; the workflow is still listed.

## Development

```sh
npm install
npm run dev        # API on :4318 (tsx watch) + Vite dev server with /api proxied
npm test           # Vitest
npm run typecheck
npm run build      # dist/web (SPA) + dist/node (server)
```

Layout: `src/core` holds the deep modules (no HTTP or UI), `src/server` is the Hono glue, and `src/web` is the React SPA. Test fixtures live in `test/fixtures`.
