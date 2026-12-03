# harness-toolkit

A local command-center companion app for Claude Code. It catalogs the skills, slash commands, agents, and workflows available to you, and lets you pin favorites into a dashboard you use while you work.

> Status: v1 feature-complete; distribution is being verified (issue #16). See the PRD (issue #1) for the full design.

## At a glance

- **Local web app**: run `npx github:gabrielzzarate/harness-toolkit` to start a localhost server and a browser UI (Vite + React + TypeScript, Hono).
- **Catalog**: scans `~/.claude`, installed plugins, and the `.claude/` folders of projects you've used, plus one team plugin marketplace with a `workflows/` folder.
- **Dashboard**: favorites in sections you name, with copy-ready trigger syntax. Reference only in v1.
- **Search**: a compact catalog list grouped by task category, with filters, plus a ⌘K palette.
- **Usage stats**: read from `~/.claude/history.jsonl`. They stay on your machine.
- **State**: `~/.config/harness-toolkit/state.json`.

## Setting up (new teammates start here)

There are two ways to run harness-toolkit. Both read the same `~/.claude` and share one state file, so you can use either or both.

| | Command-line / browser app | Mac app |
| --- | --- | --- |
| **Best for** | Any OS, or if you live in a terminal | macOS, if you'd rather have a Dock icon |
| **You need** | Node.js 20+, and git signed in to GitHub with access to this repo | The same, plus a clone of this repo and the Claude desktop app |
| **Start it** | `npx github:gabrielzzarate/harness-toolkit` | `npm run install:desktop` once, then publish your own copy of the artifact and choose **Install as app** |
| **Details** | [Getting started](#getting-started) | [Mac app](#mac-app-claude-artifact) |

**Command-line, in short:**

1. Make sure `node --version` says 20 or newer, and that git can reach this private repo (`gh auth login`, then `gh auth setup-git`, or an SSH key).
2. Run `npx github:gabrielzzarate/harness-toolkit` in a terminal you can leave open. The first run takes a minute or two while it builds; it then opens `http://127.0.0.1:4317` in your browser. Ctrl+C stops it.

**Mac app, in short:**

1. Clone this repo. Quit the Claude desktop app (⌘Q), then in the clone run `npm install` and `npm run install:desktop`. That adds a small local server the Mac app reads your files through.
2. Open Claude. Settings → Developer should list `harness-toolkit`.
3. Make your own copy of the artifact: only the person who published an artifact can use local servers from it, so a shared link won't work for you. In the clone, run `npm run build:artifact`, then ask Claude Code to publish `dist/artifact/harness-toolkit.html` as an artifact with the `desktop` capability and the `mcp` capability for `host:harness-toolkit` (tools `api_get`, `api_send`, `api_more`, `changes`).
4. Open your artifact in the Claude desktop app, allow it to use the local server when Claude asks, and choose **Install as app** if you want it in the Dock.

After pulling new changes, run `npm run build` and restart Claude, since it starts the server only at launch.

**What you'll see the first time (either way):**

1. **A welcome dialog** that explains what the app does for you. It shows once; the **?** button in the header brings it back.
2. **The team marketplace picker.** Pick our team's plugin marketplace to see its plugins (with install commands for ones you don't have) and its workflows, or **Skip**. You can change it later in **Settings**. If it isn't listed, add it in Claude Code first with `/plugin marketplace add <owner/repo>`.
3. **Your catalog.** Star the skills, commands, agents and workflows you use to pin them to your dashboard, and group them into sections.

**Where your data lives:** favorites, sections, category picks, personal workflows and settings are saved in `~/.config/harness-toolkit/state.json`. harness-toolkit reads `~/.claude` but never writes to it, and nothing leaves your machine.

**Optional: `/fav` in Claude Code.** To pick and run your starred favorites without leaving Claude Code, install the `/fav` mod at a Claude Code prompt (answer `y` to add the marketplace; user scope makes it work everywhere):

```
/plugin install harness-favorites --marketplace gabrielzzarate/harness-toolkit
```

Then `/fav` lists your favorites, `/fav 3` or `/fav grill-me` puts that one in the prompt box, and `/fav 3 the login flow` runs it right away with those arguments. More in [The /fav mod](#the-fav-mod).

## Getting started

You need **Node.js 20 or newer** and **read access to this repo** (it's private): git has to be signed in to GitHub, with an SSH key or with `gh auth login` then `gh auth setup-git`. If git says "repository not found", one of those is missing.

1. In a terminal you can leave open, run:

   ```sh
   npx github:gabrielzzarate/harness-toolkit
   ```

   The first run takes a minute or two: npm clones the repo, installs it, and builds it. Later runs start in a few seconds. It serves on `http://127.0.0.1:4317` (or the next free port) and opens your browser. Ctrl+C stops it.

2. **Pick your team marketplace.** On first launch a dialog lists the plugin marketplaces Claude Code knows about. Pick your team's to see its plugins (with install commands for the ones you don't have) and its workflows, or **Skip**. Either answer is remembered; change it any time in **Settings**. If your team's marketplace isn't listed, add it in Claude Code with `/plugin marketplace add <owner/repo>` first.

3. **Pin what you use.** Star items in the catalog to put them on your dashboard, and group them into sections.

Your favorites, sections, category picks, and personal workflows are saved in `~/.config/harness-toolkit/state.json` (see `HARNESS_TOOLKIT_STATE` below). harness-toolkit reads `~/.claude` but never writes to it, and nothing leaves your machine.

From a clone, `npm start` does the same: it builds on first run, then serves.

Inside Claude Code, the `/companion` command from the team marketplace prints these launch steps (see [The /companion plugin](#the-companion-plugin)).

## Options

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

## Personal workflows

Create your own with **New workflow** in the header: give it a title, an optional one-line description and when/why prose, then add steps by searching the catalog. A picked item becomes its trigger syntax (`/grill-me`, `@agent-reviewer`), or its full ID for another workflow. Reorder steps by dragging or with the ↑/↓ buttons, and add markdown notes to any step. Each step shows live whether it resolves.

Personal workflows are stored in the state file under `workflows`, keyed by a name made from the title when you create it (`plan-to-issues`, or `plan-to-issues-2` if taken). The name doesn't change when you retitle the workflow, so its catalog ID `workflow:personal/<name>`, favorites, and links stay put. They behave like team workflows: they're in the catalog and the ⌘K palette, can be favorited, and show up in "Used in workflows" lists. Deleting one also removes it from your dashboard.

To propose one to your team, open it and click **Download .md** (or **Copy markdown**). The file is in the team workflow format above. Add it as `workflows/<name>.md` in the team marketplace repo and open a PR.

| Endpoint | |
| --- | --- |
| `POST /api/workflows` | Create: `{ title, description?, body?, steps: [{ use, notes? }], name? }` |
| `PUT /api/workflows/:name` | Update any of `title`, `description`, `body`, `steps` (the list replaces the old one) |
| `DELETE /api/workflows/:name` | Delete it, and its favorite |
| `GET /api/workflows/:name/export` | The workflow file, as a `<name>.md` download |

## The /companion plugin

`plugin/companion/` is a tiny Claude Code plugin with one command, `/companion`, that tells you how to launch harness-toolkit (and starts it in the background if you ask). It's meant to live in the team marketplace repo. To publish it there, copy the folder to `plugins/companion/` in that repo and add an entry to its `.claude-plugin/marketplace.json`:

```json
{
  "name": "companion",
  "source": "./plugins/companion",
  "description": "How to launch harness-toolkit, the local dashboard for your skills, commands, agents, and workflows."
}
```

Teammates then install it with `/plugin install companion@<marketplace-name>`.

## The /fav mod

`plugin/harness-favorites/` is a Claude Code mod that adds `/fav`: it lists the favorites you starred in the dashboard and puts the one you pick in the prompt box, or runs it right away when you add arguments (`/fav 3 the login flow`). It reads the same `state.json`, so stars from the CLI and the Mac app both show up. Install it at a Claude Code prompt with:

```
/plugin install harness-favorites --marketplace gabrielzzarate/harness-toolkit
```

See [its README](plugin/harness-favorites/README.md) for the details.

## Mac app (Claude artifact)

harness-toolkit also runs as a Claude artifact you install as a Mac app, with its own window and Dock icon. Its API runs in a small local MCP server that the Claude desktop app starts, so the app needs no full access to your computer (some organizations don't allow full access).

1. Quit the Claude desktop app (⌘Q). In this folder, run `npm install`, then `npm run install:desktop`. That builds the server and adds `harness-toolkit` to `~/Library/Application Support/Claude/claude_desktop_config.json`, keeping a backup next to it.
2. Open Claude. Settings → Developer should list `harness-toolkit`.
3. Open the [Harness Toolkit artifact](https://claude.ai/artifact/54fmxdhmHjH7tXkZr5pWfS) in the Claude desktop app, allow it to use the local server when Claude asks, and choose **Install as app** if you want it in the Dock.

The server reads `~/.claude` and saves `~/.config/harness-toolkit/state.json`, the same state file the command-line version uses, so both share your favorites and settings. `CLAUDE_CONFIG_DIR`, `HARNESS_TOOLKIT_STATE` and `XDG_CONFIG_HOME` are read when they were set while running `npm run install:desktop`.

Differences from the command-line version:

- The page checks the server for changes every 3 seconds while it is visible, and when it gets focus, instead of holding an event stream open.
- Only the artifact's owner can use local servers from it for now, so teammates need their own copy of the artifact.
- After pulling server changes, run `npm run build` and restart Claude: it starts the server once, at launch.

To publish a new version, run `npm run build:artifact` and publish `dist/artifact/harness-toolkit.html` to the same artifact with the `desktop` capability and the `mcp` capability for `host:harness-toolkit` (tools `api_get`, `api_send`, `api_more`, `changes`). From Claude Code, ask Claude to publish it to that URL.

## Development

```sh
npm install
npm run dev        # API on :4318 (tsx watch) + Vite dev server with /api proxied
npm test           # Vitest
npm run typecheck
npm run build      # dist/web (SPA) + dist/node (server)
npm run build:artifact  # dist/artifact/harness-toolkit.html, the Mac app
```

Layout: `src/core` holds the deep modules (no HTTP or UI), `src/server` is the Hono glue, `src/web` is the React SPA, `src/mcp` is the local MCP server that serves the same API to the Mac app, and `src/artifact` is the Mac app's entry: the same UI, calling that server through the Claude desktop app. Test fixtures live in `test/fixtures`. `plugin/companion` and `plugin/harness-favorites` are the Claude Code plugins above; they aren't part of the npm package.
