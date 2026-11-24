---
description: How to launch harness-toolkit, the local dashboard for your skills, commands, agents, and workflows
---

Tell the user how to launch harness-toolkit, using the points below. Keep it short: the command first, then only the notes that apply.

**Launch** it in a separate terminal (it keeps running while it serves the dashboard):

```sh
npx github:gabrielzzarate/harness-toolkit
```

It opens the dashboard in the browser at `http://127.0.0.1:4317` (or the next free port). The first run takes a minute or two while npm installs and builds it; later runs start in seconds. Stop it with Ctrl+C.

**Notes:**

- It needs Node.js 20 or newer (`node --version`).
- The repo is private: they need read access to `gabrielzzarate/harness-toolkit` on GitHub and git signed in to GitHub (an SSH key, or `gh auth login` followed by `gh auth setup-git`). A "repository not found" or permission error from git means one of these is missing.
- On first launch it asks which plugin marketplace is the team's. Pick the team marketplace to see the team's plugins and workflows, or skip and choose later in Settings.
- Options: `--port <n>` picks a port, `--no-open` skips opening the browser.
- Its own settings (favorites, sections, personal workflows) live in `~/.config/harness-toolkit/state.json`. It only reads `~/.claude`; it never changes it.

If the user asks you to start it for them, run `npx github:gabrielzzarate/harness-toolkit` with the Bash tool in the background (it doesn't exit on its own), wait for the line `harness-toolkit running at <url>`, and give them that URL.
