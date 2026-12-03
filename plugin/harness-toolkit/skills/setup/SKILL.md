---
name: setup
description: Set up, update or repair Harness Toolkit, the Mac app that shows your Claude Code skills, agents and favorites. Installs its local server and publishes your own copy of its artifact. Use when someone asks to install, set up, update or fix Harness Toolkit.
---

# Harness Toolkit setup

The person may never have used a terminal. You run every command; they only answer questions and click. Speak in plain words, one short paragraph at a time, and say what each step is for before you run it.

Harness Toolkit has two halves, and both are per person:

- a **local server** (Node) in `~/.harness-toolkit/app`, that the Claude desktop app starts from its config, and
- the person's **own artifact**, a page published from their account. Claude lets only an artifact's owner call local servers, so a coworker's link never works for them.

## 1. Check the basics

- macOS, with `/Applications/Claude.app` present.
- This session has the `Artifact` tool. If not, stop: tell them to open the **Code** tab of the Claude desktop app and ask again there.

Done when both hold.

## 2. Tools: git and Node 20+

- **git:** `xcode-select -p` succeeds. If not, ask first, then run `xcode-select --install`. Apple's dialog opens: they click **Install** and tell you when it finishes (several minutes).
- **Node:** use the first of these whose `--version` is v20 or newer: `command -v node`, the newest `~/.nvm/versions/node/*/bin/node`, `/opt/homebrew/bin/node`, `/usr/local/bin/node`. If none, ask first, then:
  1. Read `https://nodejs.org/dist/index.json` and take the first release whose `lts` is not `false`.
  2. Download `node-<version>.pkg` from `https://nodejs.org/dist/<version>/` into your scratchpad, and check it against that folder's `SHASUMS256.txt`.
  3. `open` it. They click through the installer and type their Mac password. Node lands in `/usr/local/bin/node`.

Put the chosen Node's folder first on `PATH` for every later command. Done when `git --version` and `node --version` (v20+) both print.

## 3. Get and build the code

- Missing `~/.harness-toolkit/app`: `git clone https://github.com/gabrielzzarate/harness-toolkit.git ~/.harness-toolkit/app`.
- Present: first check it is a clean clone of this repo: `git -C ~/.harness-toolkit/app status --porcelain` prints nothing, and `git -C ~/.harness-toolkit/app remote get-url origin` names `gabrielzzarate/harness-toolkit`. Either one off: stop and ask. Then note `git -C ~/.harness-toolkit/app rev-parse HEAD` as the old revision and run `git -C ~/.harness-toolkit/app pull --ff-only`.
- In that folder: `npm ci --no-audit --no-fund` (it builds the server), then `npm run build:artifact`.

Done when `dist/node/mcp/main.js` and `dist/artifact/harness-toolkit.html` exist.

## 4. Publish their artifact

Copy `dist/artifact/harness-toolkit.html` into your scratchpad and publish that copy. It is the page step 3 just built from the repo's source.

- `~/.harness-toolkit/artifact-url` exists: read that artifact, then publish to its `url`.
- Otherwise: a new artifact titled `Harness Toolkit`, icon `toolbox`, then write its URL to `~/.harness-toolkit/artifact-url`.

Every publish passes these capabilities exactly:

```json
{"desktop": {}, "mcp": {"servers": [{"server": "host:harness-toolkit", "tools": ["api_get", "api_send", "api_more", "changes"]}]}}
```

Done when the publish result shows both capabilities and the URL file holds the link.

## 5. Register the server with Claude

Run `node scripts/register-when-claude-quits.mjs --status` in the app folder, with the Node from step 2. It checks the config entry's server path and its Node:

- `registered`, on a first install or an update whose `git diff --quiet <old revision> HEAD -- src scripts package.json package-lock.json tsconfig.build.json` passes: nothing to do. Skip to step 6.
- `elsewhere: <path>`: Claude starts another copy, probably a developer's checkout. Ask before replacing it.
- Otherwise (`missing`, `stale: …`, or the update changed those paths): run `node scripts/register-when-claude-quits.mjs --detach`. It waits for Claude to quit, adds the server to Claude's config, then reopens Claude. Claude must be closed while its config changes, which is why the person quits it.

Done when `--status` says `registered`, or the helper reports it is waiting.

## 6. Hand over

Tell them, in this order:

1. Press **⌘Q** in the main Claude window (only when step 5 started the helper). Claude closes and reopens by itself within about 10 seconds. This chat stays in the session list.
2. Open their link (give it) in the Claude desktop app. Click **Allow** when Claude asks about Harness Toolkit's local server.
3. Optional: **Install as app** puts it in the Dock.
4. To update later, ask Claude to "update Harness Toolkit".

## When something goes wrong

- The page names an error code: `server_not_connected` means step 5 has not finished; run `--status`, and read `~/Library/Logs/harness-toolkit/register.log`.
- The helper's log says it gave up: Claude was not quit within 30 minutes. Run `--detach` again.
- `not_in_manifest` or `cancelled`: they declined access. They can turn it on in the app's **Permissions** (Harness Toolkit menu) and press **Check again**.
