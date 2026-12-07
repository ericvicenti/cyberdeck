# Cyberdeck — agent notes

Read `AGENTS.md` first: Eric authorizes direct-to-main changes and immediate fleet-wide
deployment for Cyberdeck requests/complaints, without PRs, until further notice.

Bun + TypeScript daemon (Hono, bun:sqlite) with a React/Vite/Tailwind UI. No Node, no npm —
use `bun` for everything.

- `src/daemon/` — the service. Entry: `main.ts`. HTTP+WS on 127.0.0.1:4777, bearer-token
  auth (`~/.cyberdeck/token`). SQLite at `~/.cyberdeck/cyberdeck.db`.
- `src/daemon/indexer/` — fs/git scanning and risk scoring.
- `src/cli/cyberdeck.ts` — CLI; installed as a shim by `install.sh`.
- `ui/` — Vite root; builds to `dist/ui`, served by the daemon.
- `src/daemon/api/control.ts` — the control module (Projects / Agents / Services views). It never
  parses the private Fleet repo itself: it shells out to `<fleetDir>/bin/fleet.ts … --json` (config
  `fleetDir`, default `~/Code/Fleet`), caches reads 20 s, probes services every 5 min, serves collab run
  logs from `~/.fleet/runs/<id>/`, and (when `collab.auto` is on) runs `fleet collab tick` on a timer.
  The JSON contract lives with the CLI; tests use the stub in `tests/fixtures/fleet/bin/fleet.ts`.
  Projects ⇄ services: a project's `services: [host/name, …]` frontmatter (`*` = one segment) is matched against probe
  rows client-side (`ui/lib/control.ts`: `serviceMatches`, `servicesForProject`, `projectsForService`); the Projects
  view lists a project's services, the Services view tags each row and host with its projects. `ui/lib/hosts.ts`
  (`openOnHost`) runs a command on any fleet host: natively on this node or a paired online node, else `ssh <alias>`
  from here (the alias comes from `status.hosts[].ssh`). Service log/restart commands per type: `serviceLogCmd`,
  `serviceRestartCmd`. Tests: `tests/control-links.test.ts`.
- `src/daemon/api/mcp.ts` — the MCP server (`POST /api/mcp`, Streamable HTTP, a fresh
  McpServer per request) that makes the node and the deck callable from Seed Agents. It reuses
  the `Control` handle `registerControlRoutes` returns; tool names stay short because Seed
  prefixes them (`cyberdeck__status`). Tests drive it with the real MCP client (`tests/mcp.test.ts`).
  Keep `docs/AGENTS.md` in sync when adding a tool.
- `src/daemon/api/dashboard.ts` — `GET /api/dashboard`, the home page's widgets: Claude Code and Codex
  rate limits read with the CLIs' own sign-ins (keychain / `~/.claude/.credentials.json`, `~/.codex/auth.json`;
  Codex falls back to the newest transcript's `rate_limits`), disks, system, prompts-per-day, repo redundancy
  and the backup placeholder (`config.backup`, ROADMAP M2). 60 s usage cache; `CYBERDECK_USAGE_NET=0` keeps
  tests off the keychain and the network. UI: `ui/views/Home.tsx` + `ui/components/Widgets.tsx`.
  Home is fleet-wide: it reads this node's own numbers and every paired node's through
  `/api/nodes/:id/proxy/dashboard`, then lists each machine by name (Storage, Systems, Repo safety; Activity and
  safety totals are sums; Deck hosts without a node appear in Systems).
  Limit resets: Codex credits are listed/spent through the official `codex app-server` (`src/daemon/codexrpc.ts`,
  routes `/api/usage/codex/resets|reset`, stub `tests/fixtures/codex/app-server.ts` via `CYBERDECK_CODEX_APP_SERVER`);
  Claude's is only granted to Claude Code, so the button opens a `claude '/limit-reset'` session.
- Disks (`ui/views/Disks.tsx`, `#/disks`): every volume on every machine in one view: a treemap (area = capacity,
  fill = how full), a "needs attention" list, then per machine each volume split into its biggest folders, ZFS pools by
  disk group, and physical drives with SMART counters. Each node answers `GET /api/disks/map` (`src/daemon/drives.ts`:
  pure parsers for `zpool list -vHp`, `zpool status -v`, `lsblk -J`, `smartctl -j`, `du -d 3`; hardware cached 30 min,
  folder walks in `volume_walks`, never started unasked on an unhealthy pool); a node on an older build is shown from `/api/disks` alone. The rules the
  view applies (treemap layout, findings, segments, drive health) are pure in `src/shared/diskview.ts`. The UI must not
  import runtime code from `src/daemon/` (types only). Tests: `tests/drives.test.ts`.
- **Fleet-first views, no page-wide machine selection** (`docs/FLEET.md` §7). `ui/lib/api.ts` addresses a node
  explicitly on every call (`api(path, { node })`, `apiOn`, `post(path, body, node)`, `rawUrl(path, params, node)`;
  `""` = the daemon serving the page, else `/api/nodes/:id/proxy/…`); `routeNode(params)` reads a view's own
  `?node=` and `navigate()` never carries `node` from one view to the next. `ui/lib/fleet.ts` has the shared node list
  (`useFleet`, `refreshNodes` after pairing), `useFleetQuery` (ask every online node, keep each node's last good answer
  and its own error) and `useOverview` (the Deck from this node, else the first peer with the checkout; `source` says
  which). `src/shared/fleetview.ts` holds the pure merge rules: host-bound rows are `${node}:${key}`, projects are never
  unioned, `servingHost`/`resolveHost` separate "the machine serving the page" from "the machine the Deck was read from".
  Fleet-wide views: Projects (one list, every machine's checkouts grouped under each project), Sessions, cmux, Data
  (`?node=` filter: absent = every machine, `self` = this one), Agents, Services, Home. Machine-bound views carry the
  node in their URL and pick it in place with `ui/components/NodePicker.tsx`: Files, Editor, Cloud, Desktop, Seed.
  Tests: `tests/fleetview.test.ts`, e2e "fleet: …", `tests/navigation-browser.test.ts`.
- `docs/` — the knowledgebase. `docs/BRIEF.md` is the authoritative vision;
  `docs/ARCHITECTURE.md` is canonical for schema/API; `docs/ROADMAP.md` tracks milestones.
  Keep docs in sync when changing schema or routes.

Verify changes with `bun run typecheck`, `bun run build`, and `bun run test`
(63+ tests: unit + API + PTY + a sandboxed install.sh run + Playwright e2e that boots a
real daemon and drives the built UI in headless Chromium — run `bun run build` first so
e2e tests the current UI). `bun run test:unit` is the fast subset.

Fleet nodes auto-update: each daemon checks origin hourly (and 90s after boot),
sweeps peers every 15 min, and nudges any node on a different commit to update
(`autoUpdate` in config; POST /api/system/update). A `git push` to main is a
fleet-wide deploy within the hour, or within ~30s of any UI being open.
The updater pins the boot commit at startup (`src/daemon/updater.ts` `ensureBoot`) and
counts drift from boot, not from the checkout's current HEAD; that way an external
`git pull` on `~/.cyberdeck/src` (other routines do this) still trips a restart on the
next tick instead of being masked as "already up to date".

Gotchas:
- bun:sqlite named params need `$`-prefixed keys at bind time.
- `~/Code` is itself a stray git repo; the scanner special-cases roots that contain `.git`.
- The installed service runs from `~/.cyberdeck/src` (a clone), not this checkout.
  Public repo: https://github.com/ericvicenti/cyberdeck — both this checkout and
  `~/.cyberdeck/src` track it as origin. Deploy = commit + `git push`, then
  `git -C ~/.cyberdeck/src pull && (cd ~/.cyberdeck/src && bun install && bun run build)
  && cyberdeck restart`. Servers install via the curl one-liner in README.md.
- Shell scripts must be pure ASCII (bash parses multibyte chars into variable names under
  `set -u`); tests/install.test.ts enforces this.
- node-pty does not work under Bun; the web terminal uses `bun-pty`.
- Playwright e2e needs `bunx playwright install chromium` once per machine.

cmux: `src/daemon/api/cmux.ts` drives Eric's cmux terminal multiplexer through its CLI (`/Applications/cmux.app/Contents/Resources/bin/cmux` or PATH) with validated argv only; `ui/views/Cmux.tsx` is the view.
Cloud AI: `src/daemon/browser.ts` runs persistent headless Chromium profiles (playwright, `~/.cyberdeck/browser/<profile>`) streamed to `ui/views/RemoteBrowser.tsx` over CDP; `src/daemon/cloud.ts` archives chatgpt.com / claude.ai conversations through those logged-in profiles into `<fleetDir>/cloud/` (format in `renderMarkdown`); `ui/views/Cloud.tsx` is the view. Unofficial site endpoints: keep fetchers defensive.

Live sessions + prompt bar: a terminal is a daemon-owned session (`src/daemon/sessions.ts`, routes in
`src/daemon/api/sessions.ts`: `/api/sessions`, WS `/api/sessions/:id/attach`, `/api/harness/caps`), not a
per-WebSocket PTY, so it keeps running when the browser leaves and any number of clients can attach and get the
backlog replayed. Runner `tmux` (session `cd-<id>`, re-attached on boot) survives daemon restarts; runner `pty` does
not, and `setUpdateGuard` defers auto-updates while any pty session runs (manual `POST /api/system/update` still
applies). Remote nodes: REST through `/api/nodes/:id/proxy/sessions…`, attach through `/api/nodes/:id/sessions/:sid/attach`.
The sticky prompt bar (`ui/components/PromptBar.tsx`, mounted in `App.tsx`) starts sessions from any view; the
auto harness selector is the pure planner `src/shared/harness.ts` (shared by UI and tests): `$ cmd` = shell,
`cc:`/`cx:` prefixes, `@node`, `#project`, plus plain mentions of hosts, projects, repos, "claude"/"codex"; it
uses the project's `hosts` to pick the machine and each node's caps (claude/codex/tmux on the login shell PATH) to
pick agent and runner, and reports `reasons` + `pinned` for the chips. `ui/lib/sessions.ts` is the client
(explicit node addressing, `useLiveSessions` polls every online node); `ui/views/Term.tsx` is tabs-over-sessions;
`ui/lib/terms.ts` keeps `openTerminal` for other views. `/api/term` (ephemeral PTY) still exists for the fleet proxy
and tests. `CYBERDECK_SESSIONS_TMUX=0` forces the pty runner (the e2e daemons set it so test sessions die with them).
Starting a `cc` session pre-accepts Claude Code's folder-trust and external-CLAUDE.md-imports prompts for that cwd
(`trustClaudeDir` writes `projects[<cwd>].hasTrustDialogAccepted` + `hasClaudeMdExternalIncludesApproved/WarningShown`
into `~/.claude.json`, or `$CLAUDE_CONFIG_DIR/.claude.json`; an explicit earlier "no" to imports is kept), so the agent
starts straight into the prompt. Tests: `tests/sessions.test.ts`, `tests/harness.test.ts`, e2e "prompt bar"/"sessions survive".

Seed agents UI: the Seed view and local/paired-node Seed sessions render Seed's own agents UI from the published, exactly pinned
`@seed-hypermedia/agents-ui` package. Fix shared UI behavior in Seed and upgrade the package here. Host side:
`ui/lib/seed-agents.ts`, `ui/views/SeedAgents.tsx`, `src/daemon/api/seed-agents.ts`
(remote signing restricted to AgentsAction envelopes, cookie-gated same-origin proxies). Tests: `tests/seed-agents.test.ts`, e2e in `tests/voice.test.ts`.

Casework Desk (the iPad/iPhone app, `docs/CASEWORK.md`): every node is its workflow server (`src/daemon/api/casework.ts`). The
home scene `casework/cyberdeck.tsx` runs the entire web UI in the app's WebView (Deck tab) plus native tabs; `CASEWORK_APPS`
are example apps served as their own scenes, first the kitchen sink (`casework/kitchen-sink.tsx` + `casework/kitchen/`, media in
`casework/samples/` at `/samples/:name`). Its web half is Applications → Kitchen sink (`ui/views/CaseworkConsole.tsx`, a console
peer on `/control`: presets, commands, events, WebRTC call signalling). Experiences may import only `NATIVE_MODULES`; every
top-level `casework/*.tsx` is compiled as a module, so shared pieces go in a subfolder. A kiosk node stacks `screen-remote` over
the deck. The owner's tailnet device is fully trusted even when its page carries the scoped pairing key. Tests:
`tests/casework.test.ts`, `tests/casework-apps.test.ts`, e2e "applications: the Casework kitchen sink".
