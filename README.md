# harness-toolkit

A local command-center companion app for Claude Code. It catalogs the skills, slash commands, agents, and workflows available to you, and lets you pin favorites into a dashboard you use while you work.

> Status: planning. See the PRD issue for the full design.

## At a glance

- **Local web app**: run `npx github:gabrielzzarate/harness-toolkit` to start a localhost server and a browser UI (Vite + React + TypeScript, Hono).
- **Catalog**: scans `~/.claude`, installed plugins, and the `.claude/` folders of projects you've used, plus one team plugin marketplace with a `workflows/` folder.
- **Dashboard**: favorites in sections you name, with copy-ready trigger syntax. Reference only in v1.
- **Search**: a catalog grid with filters, plus a ⌘K palette.
- **Usage stats**: read from `~/.claude/history.jsonl`. They stay on your machine.
- **State**: `~/.config/harness-toolkit/state.json`.
