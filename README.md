# harness-toolkit

A local command-center companion app for Claude Code. It catalogs the skills, slash commands, agents, and workflows available to you, and lets you pin favorites into a dashboard you use while you work.

> Status: early. It currently lists your user-level skills. See the PRD (issue #1) for the full design.

## At a glance

- **Local web app**: run `npx github:gabrielzzarate/harness-toolkit` to start a localhost server and a browser UI (Vite + React + TypeScript, Hono).
- **Catalog**: scans `~/.claude`, installed plugins, and the `.claude/` folders of projects you've used, plus one team plugin marketplace with a `workflows/` folder.
- **Dashboard**: favorites in sections you name, with copy-ready trigger syntax. Reference only in v1.
- **Search**: a catalog grid with filters, plus a ⌘K palette.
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

## Development

```sh
npm install
npm run dev        # API on :4318 (tsx watch) + Vite dev server with /api proxied
npm test           # Vitest
npm run typecheck
npm run build      # dist/web (SPA) + dist/node (server)
```

Layout: `src/core` holds the deep modules (no HTTP or UI), `src/server` is the Hono glue, and `src/web` is the React SPA. Test fixtures live in `test/fixtures`.
