# Cyberdeck navigation coverage

Updated 2027-01-02. Open coverage is listed with each route owner.
The nightly routine and fleet deployment status live in Deck's
`handoff/routines/cyberdeck-navigation/2027-01-02.md`.

## Source and rollout status

The shared router, administrative views, Casework device selection and Cloud
bridge are now reconciled into main from this routine's exact owned patches.
The newer Seed and Desktop views are retained. Seed nested paths use the same
history writer, including replace notifications and node-preserving new-window
links; malformed and unknown nested paths render a not-found view. Services and
cmux now distinguish missing selections from ordinary content. Native keyboard
Enter/save events reach React and editors; the TV runtime is on main.
The October 19–21 Editor, Vault player and Casework continuity work is now
reconciled into current main with its production-bundle browser tests.

## URL contract

`#/view?key=value&node=<paired-id>` is authoritative. Missing `node` means the
serving machine, even when local storage remembers another machine. Internal
navigation never carries `node` from one view to the next: a link states its own
machine (Files, Editor, Cloud, Desktop, Seed and a session tab are machine-bound;
Projects, Sessions, cmux, Data, Agents, Services and Home span the fleet and have no
node of their own, except Data's `node` filter). There is no page-wide machine
selector. The server still authenticates every API/proxy request; node IDs are
path-encoded. Node-scoped components remount only when that node changes, not on
query edits.
Applications (with Afterglow's music tab) and the physical screen remote retain their existing
serving-node behavior.

`ui/lib/navigation.ts` owns parsing, sorted query serialization, push/replace,
legacy aliases, merged parameter updates, and route titles. `edit` coalesces an
input interaction into one undoable entry. Default selections use replace;
explicit entity/tab selections push. No-op writes create no entry. Query values
are split at the first `?`, then encoded by URLSearchParams. Unknown top-level
routes show Page not found. Future changes should normalize further view-specific
parameters rather than hiding an invalid selected entity with the first result.

Dynamic titles belong to an exact fragment and have an owner-specific cleanup.
Stale requests must be cancelled or generation-checked before publishing content
or titles. The authentication screen owns `Locked · Cyberdeck`, preserves the
requested fragment, and reloads it after unlocking.

A URL describes content; it must not replay a command. In particular,
`#/term?cwd=…` opens a prefilled **New session** form. Only Open creates the shell.
Once created the URL identifies the durable session. Closing a browser attachment
does not terminate the daemon-owned process.

## Complete route and state-owner inventory

“Covered” below describes the implemented state, not all acceptance criteria for
that view. Runtime operations, drafts, selection for destructive actions, and
credentials should not be replayed from a link.

| Route / owner | Navigable state | Coverage / remaining work |
| --- | --- | --- |
| main / PWA / token and OAuth bootstrap | token entry, OAuth return, install manifest | Spotify OAuth restores a validated, tab-local return fragment after state verification. Callback codes are removed and cannot enter shared URLs; invalid state cannot choose a return destination. |
| App / api / navigation | primary view, node, not-found, auth, titles | Covered, including legacy `service`→`svc`, Steam app→Vault tab. Home, Controls, Services, Projects and Data discard unused query parameters and keep one value per visible filter. Other views retain their own parameter contracts. |
| `fleet` / Home | local/fleet overview, node links; pairing and account/reset dialogs; NetworkMap selected endpoints | Overview and node links covered. `networkFrom` / `networkTo` identify an inspected connection by host name, independent of the serving node. Selections push once; partial/whitespace links replace canonical defaults; Back/Forward, reload and fresh tabs restore both endpoints. Unknown/same-host links keep honest errors and titles; unavailable telemetry retains the requested pair. Pairing/reset/benchmark actions remain explicit and never replay from links. |
| `disks` / Disks | capacity map target, machine, volume, measured folder branch, pool error disclosure | Links name the node and both volume identifiers. Additional open branches and pool disclosures survive focus changes. Missing measurements, offline or unknown nodes and denied maps keep their URL and title. |
| `storage` / Storage | node, filesystem and mount identify a volume; loading, last reading, errors and retry | Added to this inventory after the November 12–13 storage changes. Canonical explicit `node=self`, first-value singleton parameters, direct/reload/new-tab/history restoration and both identity fields are covered (November 14). Missing, invalid, unpaired/offline, denied, unavailable and malformed reads have owned titles. Peer reads wait for fleet discovery; delayed/overlapping reads cannot restore old errors, replace newer readings, rename another view or lock another node. Retry retains the URL; a failed refresh preserves a visibly marked last reading. |
| `decisions` / Decisions | expanded queue cards, Add form, answers and drafts | Card headings link to a single item. Repeated `item` parameters restore all expanded cards in stable order. `panel=add` reopens the form. Reads distinguish a missing decision, an unavailable review source, a failed queue and a locked session. Answers and draft text stay out of URLs. The queue belongs to the serving host. |
| `controls` / Controls | control diagram, bindings/editor, reset notice | Controller Back uses dashboard history, including nested app routes. The controller keyboard can commit or cancel text without changing routes. Binding changes are settings, not navigation. Keyboard/gamepad mode preferences remain local. |
| `applications` / Applications | application id, Casework example, pairing dialog, reload | Id, unknown-id and unavailable-listing errors/titles covered; failed lookups retain the requested link instead of showing an ordinary app list. The connection instructions use `panel=connect`. Showing the QR requires an explicit click. Catalog retry reads the same link in place. Visited generic iframe documents now survive primary-view, application and node navigation. Opening the application card restores its registered entry in the existing iframe, including its initial query and fragment. Opt-in generic SPA navigation restores root-relative child routes/titles via an origin/source/request-bound bridge and keeps one history owner. Commander has a bridge integration for its main views, trainer tabs/inspectors/filters, workshop tabs/run inspection, community directory and active-match menu/chat/help/workshop. Replay reads now distinguish missing, denied, unavailable and invalid content; directory reads have route-bound error titles, retry and hidden-response protection. Match/decision archive reads now validate selected identities, page data and rendered board shapes; missing/denied/unavailable/invalid outcomes retry at the same URL without replacing the inspector or issuing commands (November 10). Other malformed responses and real remote-match availability still need coverage. Unsupported nested links in noncooperating apps report a restoration error. See `docs/EMBEDDED-NAVIGATION.md`. |
| `applications?app=crate` / Clipper Crate | owned and Rekordbox playlists, folders, query, sort and selected rows | A retained iframe shares canonical child routes and titles with Applications. The parent owns Back/Forward. Existing playback survives view changes. Fresh links read the library without starting audio. Compact ranges and occurrence IDs restore multiselection. Larger selections use a content-addressed row-ID snapshot in Crate’s private library. Reopening its short link reads that snapshot. Missing/denied reads keep the URL, and a delayed save cannot replace a later selection or a restored visit. |
| `applications?app=soniq` / Soniq | studio track/scene/bar/step, steps/piano editor, library query/category/source/offset, project and export dialogs | Clipper's Studio cooperates with the retained frame for track/scene/bar/step, editor mode, library visibility/query/category/source/page/sample, and the Projects dialog/selected snapshot. Direct links, reload, new tabs, Back/Forward and truthful errors/titles are covered. Links select snapshots without loading them; only Load selected snapshot changes the project. Project list loading, denied/unavailable reads, retry and late-response isolation are covered. A real AudioContext with a verified silent sink survives dialog/history/primary-view changes. External project changes retain selected IDs with honest errors; delayed load/import completions cannot reset a later selection or navigation round trip. Invalid-link recovery uses parent history and retains the same iframe. Piano-roll octave 0–8 now restores through canonical links, reload and history; the default 4 is omitted. Nondefault visible ranges name the title, and switching editors retains the selected range without changing notes or audio ownership. Starlight's separate older prototype is preserved. |
| `applications?app=afterglow` / AfterglowFrame + BoticalMedia/public/navigation.js | child route, season/episode, search/filter, person dialog, music and YouTube state | Credit roles restore on person pages and in the private person dialog. Watch links identify a file by full or short ID and file index. Library links preserve tab, filter, page and show season. Opening a paused, incomplete file waits for explicit resume. Rapid child selections and encoded Unicode search routes are covered. The bridge retains exact origin+source, parent-only history, route restoration, stable iframe, title cleanup. Browser regressions now prove document/timer continuity across primary views, other apps and node changes, plus hidden-message isolation and route/title restoration. A pending parent route rejects stale child acknowledgements. Aliases replace the current entry. An invalid watch route leaves the player untouched and offers a link to the Library. No production media is played by these checks. |
| `applications?app=vimm` / Vault | tabs, system, query, letter, page; selected retro title modal | Covered. `game=<catalog-id>` restores a detail from its shelf/catalog/list context on fresh open, reload and history without starting playback. Invalid tab/system/query/letter/page/game values normalize; missing IDs retain an honest error/title. My list and ready-to-play metadata remain browser-local by design. |
| VaultPlayer / vault download and storage | running emulator, ROM cache, save state, native N64 handoff, pause menu | Play retains the selected game detail URL, while fresh links and reloads show details without starting or downloading a game. The owner survives app, primary-view, node and screen-remote navigation. Hidden games leave the modal top layer, release keyboard/controller handlers and cannot steal focus or titles. Resume returns to the existing core; explicit Save & exit completes it. Real NES homebrew fixtures prove continuity and responsive save/exit. An isolated RetroArch run on Enuc verified the native N64 handoff. Physical controls and the live display still need a device check. |
| SteamVault / Steam | selected game, PC tab, query; native install/game/session/cloud-save decisions | `steam=<id>` detail added, resolves from serving-node library, restores without Play. Game/cloud decision/quit remain runtime/confirmation actions. Selected PC-game links now show loading, denied/unavailable reads, unsupported machines and missing-game states with matching titles. Retry preserves history; overlapping polls cannot replace a newer read or trigger a stale lock. Keep background Steam/client/kiosk alive. |
| GamesSection / Games | installed native games and import form | Part of Applications. Play/import are actions; no automatic execution from links. |
| CaseworkConsole | selected device, events, camera/media/QR, calls, native scene actions | Selected device is covered by `device=<id>`, including canonical default, reload/history, missing-device error/title and no action replay. Visited consoles retain their socket, calls and previews across apps, primary views, node URLs and history; lock tears them down. `media=<stored-name>` fetches only an existing authenticated upload: fresh open, reload and history never capture, upload or autoplay. Invalid, missing and denied previews have matching errors/titles. Tests use synthetic devices/tracks only. |
| `applications?app=afterglow&tab=music` / Spotify (the listening room), SpotifyRecordings, SpotifyVisualizer | shelves, entities, query, pagination, recordings, immersive mode | One player everywhere, inside Afterglow: `shelf`, `id`, `q`, `radio`, `page`, `immersive` and `shelf=history&recording=<id>` restore through direct links, reload and history; OAuth returns to the requested content, including saved recordings and playlist dialogs; expanded playlist lists, archive settings and connection details are shareable; read failures and unavailable pages retain the link with an honest title and read-only retry. Late or hidden reads cannot replace another view; no link starts playback; the SDK/player stays mounted through URL and primary-view changes. Legacy `#/spotify` links are rewritten. |
| `seed` / SeedAgents + published agents UI | agent/tab/trigger/memory, session/message/tool/prompt, list pages, run, server, node | Session lists restore pages from opaque or timestamp-and-ID cursors. Older checklist revisions resolve from paged or compacted signed events when readable. Run history and workflow trees consume signed continuation cursors when the selected server supplies them. Nested paths, canonical defaults/errors, Back/Forward and node-preserving new-window links covered. Titles observe the displayed authenticated reads, including external servers; late responses are bound to the signing host/account, server and entity. Session message/prompt/tool inspectors and full tool input/output restore without replacing the transcript or composer. Agent session-list page counts restore and retry. Global/server list rounds and sub-session disclosures also restore (November 9). Server account/provider read dialogs restore through `dialog=accounts|providers`, with route-owned loading/errors and retry (November 10); write forms and credentials stay transient. Expanded transcript tool groups and recorded message Context popovers restore in Seed and Sessions (November 10). Run Code/Activity/full-entry disclosures restore from URLs and history (November 11). Run Tool calls open/collapsed state and root/child error popovers restore with displayed-read titles and graph retry (November 14). Recorded transcript tool details now restore with bounded, sorted `detail=<tool-call-id>` parameters in both Seed and Sessions (November 15). Selected details open their containing group; collapsing the group clears its details in one history transition. Composer, transcript and subscriptions survive disclosure/history edits. Workflow-plan reads have owned loading, denied/missing/unavailable/invalid states and read-only retry at the same URL. Message-share links retain selected details, server and signing node. Incoming continuation summaries, outgoing handoff summaries and full incoming projection dialogs now restore in both Seed and Sessions (November 15); namespaced, bounded `handoff=p:<event-id>|t:<call-id>` values and `panel=handoff&event=<event-id>` reconstruct recorded content without following or creating a successor. Missing handoffs keep honest titles, invalid/default values canonicalize, and history retains the composer and subscription. Standalone run graph tool details and input/output inspectors restore from recorded journal IDs (November 16), including descendant tools and workflow read/retry ownership. Recorded trigger prompt, activity and instructions disclosures restore in Seed and Sessions (November 16), including message links, missing-field titles and read-only retry. Standalone run journal subscription/signing/connection errors now own visible interruption, reconnect/retry states and titles while retaining recorded content and links (November 17). Inline run-card Tool calls lists now restore independently in Seed and Sessions with bounded, canonical per-run selections, historical completed-card restoration, matching titles and list/card read retry (November 18). Inline recorded tool details/input-output inspectors and root/descendant error popovers now restore independently of transcript-tool state in Seed and Sessions (November 19), including card ownership, delayed journal replay, graph/workflow retry, titles, canonical modal precedence and message-share details. Selected older root cards outside the latest 50 runs now restore through session/account/root-validated reads in both adapters (November 20); recovered cards, drafts and subscriptions survive disclosure/history changes. Inline run subscription/signing/socket failures now restore honest interruption/reconnect titles and read-only retry while retaining recorded content, drafts and journal ownership (November 22). Completed standalone run tools now recover through authenticated full durable journal reads, including entries outside the stream window, honest empty/missing states and independent read-only retry (November 23). December 1 adds paged session history, named workflow source and stable older Activity windows. Recorded tools, attachments and handoffs have independent recovery paths. Remaining work includes deeper plan selections and enumerating unnamed steps beyond the server window. |
| `desktop` / Desktop | selected node and connection | Direct links, discovery, status and authentication titles are covered. Connected VNC/RDP sessions and drafts survive view and machine changes. A new tab or reload requires Connect. |
| `desk` / Desk + voice | Fleet/Services/Agents glance tab, voice call, transcript, setup, mute | `tab=services` / `tab=agents` restore from fresh links and history; default fleet ignores stale local preferences, invalid tabs replace to the default, and titles match. Tab transitions retain the voice subtree without reconnecting. Calls and permissions stay explicit. The call owner now stays mounted across primary views, node changes and screen-remote navigation. Voice requests stay on the serving daemon’s hub relay; idle configuration refreshes on return. Simulated live-room tests prove no disconnect/reconnect during navigation, release of push-to-talk when hidden, and disconnect on authentication lock. Real calls/microphones are not used by tests. |
| `projects` / Projects | selected project, nested slug, unassigned repos, query and page | Unassigned rows link to Files on the reporting machine. Large lists keep their query and page on reload and through history. URL selection, canonical default, filter, title, missing project covered. Nested slugs use the same `p` key. Editing launches Files/Editor. |
| `agents` / Agents | task focus, run, log file and follow setting, session query/host/tool/page, handoff disclosure, project prefill | Covered, including late search suppression. Task selection defaults to its run. The active log restores its follow setting. Launch/task drafts remain transient. Missing tasks/runs/logs have matching errors and titles; log content is keyed to run/file so failed or late requests cannot display another selection. Invalid log names canonicalize to worker.log. Backend failure titles are covered by the same ownership rules; broader session lifecycle checks remain. |
| `services` / Services | host, service name and probe type | Each service row has a native link from Services, Projects and Desk. A service-name-only link shows matching hosts and types. Older links with one known match on a specific host acquire the reported host spelling and type with replace. Incomplete probes, unreadable inventories, denied reads and missing services retain the selected address. |
| `data` / Data | machine, root, repository query and directory page | The directory list uses 100 rows per page. Machine, root, repository query, page, errors and titles restore through history. Scanning requires an explicit action. |
| `files` / Files, TreeNode, dialogs | path, hidden files, sort/order, query, deep search, File Info, Permissions, New file and New folder dialogs | Covered, including stale listing/deep-search protection. Selected rows and expanded directory branches restore from links. File actions use only entries visible in the receiving directory. Clipboard and mutation drafts stay local. Failed directory/info has a matching title. |
| `edit` / Editor | file path, text/media/markdown, playlist; video transport mode, loop/shuffle | Text Find, its search options and the selected match restore on the receiving file. Path/title reconstruct content; empty paths and missing text have accurate views/titles. Documents are retained per node/path across files, primary views and history, preserving unsaved buffers, undo and media. Saves capture a revision and cannot clear later edits; duplicate saves are serialized. Requests and delayed media events stay bound to the original node. Hidden ended/error events cannot navigate or retitle another view. Explicit playlist selection pauses the old track; ordinary navigation leaves playback intact. Drafts remain in memory until tab close, refresh or lock. PDF previews now restore page/zoom/rotation, typed failures and passwords through the parent route (see October 27). Repeat and Shuffle restore for a media playlist without remounting its player. The playback clock and transcoder remain runtime state. |
| `term` / Term, TermPane, SeedPane, PromptBar | node/session, new-session form, cwd prefill; transcript pagination | `filter` selects the tab-strip machine (`self` = serving node, absent = every machine); `target` selects the New form destination independently of the underlying session node. Both restore on reload/new-tab/Back/Forward, and selecting a session retains its filter. Default selection waits for its owner and replaces once; offline/unknown nodes have distinct errors, delayed peers do not become false missing sessions. Seed session links use authenticated entity titles. Links never create a process. Daemon persistence covered in existing E2E. Filtered links now default within their selected machine; unknown filters, fleet lookup errors and failed/denied lists preserve honest URLs and titles. Older overlapping polls cannot replace newer content or trigger stale locks. New-session drafts survive view/history changes in memory per machine and cwd prefill; refresh/lock clears them. Explicit Open preserves newer drafts and never redirects a different view when it finishes. Terminal disconnect, exit and lost states now have matching titles; reconnect needs no route write or process restart. Seed transcript controls and deeper attachment failure diagnostics remain. |
| `cmux` / Cmux | surface, scrollback, creation form | Surface/scrollback URL/default/title covered. Polling screen response guarded. Workspace creation, input and desktop focus are explicit actions. Missing surfaces have a not-found state/title and never poll a nonexistent terminal. Backend unavailable has its own title. Machine-only links select a surface on that machine. Workspace forms restore their own machine and never fall back to another target. See the December 4 checks below. |
| `cloud` / Cloud + RemoteBrowser | profile, target URL, archive query, provider+conversation | Covered. Remote URL/title state mirrors into the parent route after a request acknowledgement; initial profile state cannot overwrite direct links, redirects replace the requested URL, page/user navigation pushes once, and Back/Forward restores without remounting the persistent browser. The UI settles unacknowledged state for older daemons during rolling updates. Missing profiles, invalid target URLs and unavailable browsers show matching errors/titles before any browser socket is opened. The archive paginates all results. Archive-only links read directly without opening a new remote browser. Machine and private-read failures remain addressable. |
| `remote` / ScreenRemote | serving kiosk, tap/drag or scroll mode, connection status | `mode=scroll` restores the gesture mode and preserves the live canvas and unsent text through history. Explicit foreign-node links leave the kiosk disconnected. Physical device input and browser-native controls still need live verification. |
| Standalone player documents | `/vault-player.html`, `/spotify-player.html` | Internal player/SDK transports, not independently reconstructable media links. Preserve their authenticated message channels; represent navigable content in their parent view. `/samples/:name` serves media bytes, not a view. |
| Markdown / Widgets / PromptBar / VolumeControl | rendering, panel links, new-run draft, session strip, volume | No independent routes. Session strip links now encode node and session in a single transition. Input/volume are actions/preferences. |

## Repeatable verification and deployment

Build first: `bun run typecheck && bun run build`.
Read-only real-browser fixtures:
`bun test tests/navigation-browser.test.ts tests/afterglow-navigation.test.ts`.
Editor, Vault and Casework continuity fixtures:
`bun test tests/navigation-browser.test.ts tests/vault-navigation.test.ts tests/casework-navigation.test.ts --timeout 30000`.
The Vault fixture uses generated original NES homebrew; Casework uses synthetic
devices, tracks and uploads. Neither suite starts production media or actions.
Real sandboxed daemon regression: `bun test tests/e2e.test.ts` (includes generated
shell/files and isolates daemon home; does not control installed sessions).
Cloud archive/browser history and rolling-protocol regressions are in
`bun test tests/cloud.test.ts tests/navigation-browser.test.ts`.
Music (Afterglow tab) URL/OAuth regression: `bun test tests/spotify.test.ts tests/spotify-e2e.test.ts --timeout 30000`.
Auth/session regressions: `bun test tests/auth.test.ts tests/sessions.test.ts`.

The 2026-10-17 keyboard regression is covered by `tests/input-mode.test.ts`,
Files deep search in `tests/navigation-browser.test.ts`, CodeMirror save in
`tests/e2e.test.ts`, and real published Seed UI submission in `tests/voice.test.ts`.
Those browser suites use isolated fake services and generated local fixtures.

Mac tar resource forks (`._*`) are metadata, not build inputs. The prebuilt installer ignores them while fingerprinting every content input and served asset; it still refuses genuine added/changed files. Browser suites should run separately from fleet builds (`bun test tests --timeout 30000`) to avoid startup timeouts on the shared Mac.

The 2026-10-18 session lifecycle checks are in `tests/afterglow-navigation.test.ts`
and `tests/navigation-browser.test.ts`. `RetainedView` mounts Applications and Desk
on their first visit, keeps their own params while hidden, and makes them inert.
`ApplicationFrames` retains only visited frame documents; hidden frames cannot own
the active title or route. The auth gate still disposes these authenticated sessions.
The screen-remote view hides the main shell instead of disposing media/voice owners.
Live smoke checks exercise the installed Afterglow wrapper with a local intercepted
child fixture, keeping production media and saved state untouched.

The TV runtime also reserves Space for the visible live Desk’s
push-to-talk control. Its global activation handler must not swallow that hold,
and hidden Desk controls must not receive keys from another view.

Editor/Seed failure and rapid-transition regressions are in `tests/navigation-browser.test.ts`;
Afterglow canonicalization and single-history checks are in `tests/afterglow-navigation.test.ts`.
Run the whole main suite with `bun test tests --timeout 30000`.


## 2026-10-22 Network Map checks and current source split

`bun test tests/network-navigation.test.ts --timeout 30000` exercises the production
bundle with read-only telemetry, including encoded node IDs, directed measurements,
selection swaps, missing hosts, delayed responses, title cleanup and authentication.
`CYBERDECK_TEST_UI=/path/to/exact/dist/ui` selects a captured installed-tree build.
`CYBERDECK_TEST_ORIGIN=<private-tunnel> CYBERDECK_TEST_TOKEN_HOST=<ssh-alias> bun scripts/check-network-navigation-live.ts`
checks actual served routes in a separate browser and rejects all API writes. Omit the
token host for local Yacht. It does not run a network benchmark or use a kiosk context.

The October 19–21 Editor/Vault/Casework lifecycle patches were recovered from the
isolated worktrees, reconciled against current main, and reverified on 2026-10-25.
Their older installed overlays and rollback history remain evidence only; current
fleet availability is recorded in the latest Deck run report.

Remaining: the nested Commander states listed below; Seed titles for URL-supplied
external servers and nested-file errors; the rest of the error/lifecycle matrix;
native/physical-device cases. Current pending hosts are recorded in the run report. This inventory is not an
app-wide acceptance claim. Network URLs describe an inspection, never a test command.


Seed metadata title checks: `bun test tests/seed-titles-browser.test.ts tests/seed-navigation.test.ts tests/navigation-browser.test.ts --timeout 30000`.
The browser fixture runs the actual published Seed UI, synthetic signed CBOR reads and
fake entity metadata. It rejects message/create/run/trigger mutations. Tests cover direct
links, nested tabs, new tabs, reload/history, focus refresh, late names across routes/nodes,
authentication cleanup, and cancellation before a follow-up metadata signature.
`CYBERDECK_TEST_UI=/path/to/exact/dist/ui` selects an installed-tree build.

`CYBERDECK_TEST_ORIGIN=<private-tunnel> CYBERDECK_TEST_TOKEN_HOST=<ssh-alias> bun scripts/check-seed-titles-live.ts`
verifies actual named agents where a live Seed identity/server is available. It allowlists
read-only signed actions and rejects other API writes; no agent is started or messaged.
Offline/no-identity hosts are reported as unavailable rather than treated as live passes.
Title lookups use only the selected node's configured server; they never sign extra
requests for an arbitrary server URL carried in a link. Existing Seed navigation and
session components retain their original ownership and are not remounted for titles.

Sessions checks: `bun test tests/navigation-browser.test.ts tests/seed-titles-browser.test.ts`.
The fixture covers filter/form destinations, defaults, fresh/history restoration, delayed
selected owners, backend errors, unknown machines, title cleanup and Seed session titles.
`CYBERDECK_TEST_ORIGIN=<private-tunnel> CYBERDECK_TEST_TOKEN_HOST=<ssh-alias> bun scripts/check-term-navigation-live.ts`
checks installed form/filter/history/error routes without attaching to a terminal or
creating a process. No-peer hosts report that live destination coverage is unavailable.


## 2026-10-23 generic embedded bridge

`bun test tests/embedded-navigation.test.ts --timeout 30000` runs the actual public
adapter in a separate-origin child against the built Cyberdeck UI. It checks direct
links/new tabs/reload, canonical defaults, one-entry navigation, no-op/replace,
Back/Forward, delayed renders, hidden session retention, origin/source/request
validation, stale titles, errors, explicit reload and authentication cleanup.
Use `CYBERDECK_TEST_UI` for a captured installed-tree build. The adapter is opt-in;
this does not claim Commander or arbitrary third-party apps adopted it. Afterglow's
protocol and source remain unchanged. See `docs/EMBEDDED-NAVIGATION.md` for the
child integration contract and the limitations of independent history writers.


## 2026-10-24 Commander adoption and measured source state

Commander has a tested implementation of the generic adapter for canonical query
routes, title updates and parent-owned history. Starlight went offline during this
run; client activation and live verification remain pending. Its child is shared by
the fleet; updating its
client assets does not require rebuilding Cyberdeck or restarting either service.
The child waits for a trusted parent before mounting a default view. Opening an
embedded trainer/replay link therefore does not initialize a game/account first.
Trusted parent origins are an explicit build configuration, never a URL parameter.

Covered child state: room invitations, replay and tactic-recording identifiers,
replay run inspection, workshop tabs/run inspection, community source/kind/ladder/
search/page, trainer tabs/matches/experiments/filter/search/limit/log worker.
Errors have matching titles and retain requested identifiers. The live Commander
seat/board and latest replay/recording owner survive internal view changes;
hidden boards ignore game keys. Links never join, leave or issue game commands.

The October 26 follow-up covers workshop tactic/version/history/editor selection,
trainer match decisions/perspectives, replay frames/perspectives and remote
invitations/session selection. Remaining Commander states are listed in that section. The adapter is
implemented; this is not deployment confirmation, full child-view coverage or app-wide acceptance.

`Commander/e2e/navigation.spec.ts` serves the actual built child and, when
`CYBERDECK_UI` is supplied, this built parent with synthetic HTTP/Socket.IO data.
Run `CYBERDECK_UI=/path/to/Cyberdeck/dist/ui bunx playwright test --config navigation.config.ts`
in the Commander checkout. It covers direct/reload/new-tab links, canonicalization,
Back/Forward, one-entry edits, rapid transitions, hidden sessions/playback, late
metadata, wrong source/origin messages and authentication disposal. No production
game or account is used by these fixtures.

`CYBERDECK_TEST_ORIGIN=<loopback-tunnel> CYBERDECK_PARENT_ORIGIN=<trusted-private-origin> CYBERDECK_TEST_TOKEN_HOST=<ssh-alias> bun scripts/check-commander-navigation-live.ts`
checks the installed Commander observatory through a real Cyberdeck parent. It
blocks API writes and all game connections, uses only trainer reads, and confines
the token to its parent origin. Omit the token host for Yacht. The separate generic
fixture verifier and Afterglow suite remain unchanged.

The October 24 capture found all seven hosts reachable. Yacht, Starlight, Enuc,
Iris, Sentinel and Clipper had clean source at `37346df`; Botical retained sixteen
source overlays at its own revision. Five of the clean hosts served the exact
new main UI artifact. Earlier Editor/Vault/Casework retention overlays remain in
the October 19–21 snapshots and Botical. Current main supersedes those exact owned
hunks after the 2026-10-25 reconciliation; do not reapply an older whole overlay.
See the Deck run reports for source fingerprints and rollback backups.


## 2026-10-24 Seed memory metadata errors

Memory titles check the selected file against its parent directory metadata, with
no second content download. Missing files/directories, directories used as files,
denied access and unavailable metadata get honest titles while preserving the URL.
Focus refresh detects deletion, and stale directory replies cannot rename another
route, node or authentication screen. A successful metadata lookup followed by a
file-content failure remains outside this title helper's coverage.

`bun test tests/seed-titles-browser.test.ts tests/seed-navigation.test.ts --timeout 30000`
covers these cases against the real published Seed UI and built Cyberdeck client,
using synthetic metadata and signatures. `CYBERDECK_TEST_UI` selects an exact host
build. `scripts/check-seed-titles-live.ts` verifies installed titles/history/reload
with authenticated read-only metadata and a deliberately nonexistent file path;
no agent, session, trigger or memory mutation is permitted.


## 2026-10-26 Commander nested selections

The shared Commander client now restores workshop tactic/version/history/editor,
trainer match decision/seat, replay frame/player perspective and remote invitation
server/room links through the existing origin/source/request-bound bridge. Browser
Back/Forward creates one selection entry and preserves mounted boards, clocks and
unsaved workshop drafts. Hidden trainer inspectors cannot handle Escape or rename
another view. A fresh replay never starts playback; elapsed playback time remains
runtime state, while Pause and Copy link capture the current position. A delayed
saved-game response cannot take over Home after closing a directly opened replay.

The configured private HTTPS parent origins and their existing private HTTP/alternate
port variants are explicit build inputs. The adapter still rejects arbitrary parents;
no wildcard/referrer trust or public endpoint was introduced. Afterglow is unchanged.

Commander checks: `CYBERDECK_UI=<Cyberdeck>/dist/ui bun x playwright test --config navigation.config.ts`;
`bun x vitest run tests/generals.test.ts tests/replays.test.ts tests/tactic-api.test.ts tests/tactics.test.ts tests/trainer.test.ts`;
`CI=1 bun x playwright test e2e/tactics.spec.ts e2e/generals.spec.ts e2e/trainer.spec.ts e2e/community.spec.ts`.
The navigation suite uses synthetic game/account data; the remote session test intercepts
the WebSocket protocol and never contacts public matchmaking.

`scripts/check-commander-navigation-live.ts` now grants private-network permission only
in its fresh browser context, avoids logging authenticated request exceptions, and
checks a real archived match's decision/perspective when available. It blocks all writes
and game sockets. Missing archives are reported as unavailable; selected missing-match
errors are always checked. The run report records exact deployment and host results.

Recorded views and inspectors now restore decision timelines and input/source/lifecycle
disclosures. Replay inspectors publish decision/frame/perspective in one transition;
explicit frame links win during restoration, including frame zero. Hidden inspectors
with the same recording ID cannot become navigation/title owners. Title cleanup checks
the last writer so a completed parent load cannot erase a nested error title.

Remaining Commander coverage: in-game tactic/menu selections; remaining
per-view failures. Remaining Cyberdeck coverage: Seed successful-metadata/content-read
failures and external-server title limits, PDF native-original/annotation cases, transcript/draft
semantics and native/physical-device cases. App-wide acceptance remains incomplete.


## 2026-10-27 PDF previews

The Editor's PDF preview now owns `page` (one-based), `zoom` (`fit`, `width`, or
25–400 percent) and `rotate` (0/90/180/270) in its existing node/path URL. Page one,
fit width and zero rotation have no query parameter. Malformed/default values
replace once; valid pages beyond the document length retain a shareable missing-page
view. Controls push one entry and no-op changes push none. Reload/new tabs and
Back/Forward restore the same page, zoom, rotation and node with matching titles.

A lazy, pinned PDF.js renderer replaces the nested browser plug-in history owner.
Documents remain loaded per node/path across primary views, other files and peers;
page/zoom changes do not refetch the file. Render cancellation and separate canvases
prevent old work from painting another selection. The preview supports selectable
page text. Passwords remain transient, survive ordinary retained-view navigation,
and are required again after refresh/lock; they never appear in links. Original
file controls (printing, forms, full-document search, annotations/bookmarks) remain
available through **Open original** in a separate Cyberdeck tab. The full reader
shares its selection as described under Original PDFs below.

File metadata distinguishes missing files, directories and unknown machines before
loading. Content failure after successful metadata, denied access, corrupt PDFs,
offline machines, retries and stale replies have explicit view/title coverage. The
serving node's 401 locks only its active view; a hidden failure cannot lock another
view, and a peer's denial does not discard the serving identity. The selected node
owns every request. File bytes use authorization headers rather than tokens in the
PDF renderer URL. Worker, fonts, CMaps and decoder assets are versioned and served
locally; no external PDF service or document script is used. [PDF.js rendering API](https://mozilla.github.io/pdf.js/examples/).

Repeatable tests: `bun run typecheck && bun run build`, then
`bun test tests/pdf-navigation.test.ts --timeout 30000`. The suite generates original
three-page content and includes an original password-protected copy (password
`fixture-password`; generated with pypdf's RC4-128 solely to exercise the reader).
Use `CYBERDECK_TEST_UI` for an exact captured host build, and optionally
`CYBERDECK_TEST_ARTIFACTS` to save the fit-width/rotated screenshots. No user's PDF
is used by the fixtures. Existing editor/media/bridge regression suites still apply.

Installed check:
`CYBERDECK_TEST_ORIGIN=<private-loopback-tunnel> CYBERDECK_TEST_PDF=<run-dir>/navigation.pdf CYBERDECK_TEST_TOKEN_HOST=<ssh-alias> bun scripts/check-pdf-navigation-live.ts`.
Create only the original fixture from `tests/fixtures/navigation-pdf.ts` in this run's
artifact directory; omit token host on Yacht. This check uses real installed assets,
worker and authenticated filesystem reads. It rejects writes, external requests,
non-fixture PDF reads and all WebSocket connections, and checks a deliberately
nonexistent path for the missing-file title. It never attaches to a kiosk or terminal.

Deployment adds the pinned `pdfjs-dist` dependency and Vite asset packaging, plus
only the PDF viewer, its scoped styles/types and the Editor integration. Exact
captured source groups are built separately, fingerprinted, backed up and activated
by atomic index replacement. Old hashed assets remain available to existing tabs.
No daemon or active session restart is necessary. See the current run report for
actual hosts, rollback paths and pending rollout status. App-wide acceptance remains
incomplete; retain the routine until the complete checklist is satisfied.


## 2026-10-29 Sessions filters, failures and drafts

A `#/term?filter=<node>` link with no session defaults only within that machine;
`filter=self` means the serving machine. An explicit `node` still takes priority
for default selection, and an explicit session keeps its own owner independently
of the tab filter. Defaults replace once. An empty selected machine opens its own
New form; unknown machines, failed reads and failed Seed listings do not silently
select another machine or imply there are no sessions. Valid local sessions stay
usable when fleet metadata is unavailable. Errors have matching titles and Retry.

Session reads keep per-machine request revisions: an explicit session event can
supersede a pending read, while ordinary polling lets slow reads finish. Late
content, errors and 401s cannot replace a newer result. Unpaired peers cannot
reappear from delayed reads. Local 401s lock based on HTTP status, including
messages other than “Unauthorized”; peer denials leave the local identity intact.
Existing selected terminals stay attached during filter-only navigation and polling.

The New form's command and working-directory drafts are held only in the authenticated
shell's memory, keyed by destination machine and URL cwd prefill. They survive
Back/Forward and primary-view navigation; they do not cross machines or appear in
URLs, history state or browser storage. Refresh, fresh tabs and lock start from the
link's prefill. Only explicit **Open** creates a process. A pending Open cannot be
submitted twice, erase a newer draft, or navigate away from a different view/target
when it finishes. Successful selection preserves the tab filter.

Repeatable checks: `bun run typecheck && bun run build`, then
`bun test tests/term-navigation.test.ts --timeout 30000` and the existing navigation,
embedded bridge, Seed and sessions regressions. The new suite uses synthetic lists,
inert sockets and explicit fake creation responses, never actual shells or messages.
`scripts/check-term-navigation-live.ts` checks installed assets and real fleet reads;
its failed-session response exists only in the fresh test browser. All WebSockets,
external requests and API writes are blocked. It verifies form destinations, history,
reload/new tabs, draft disposal, missing filters/machines and error-title cleanup.

Terminal attachment checks are in `bun test tests/term-navigation.test.ts --timeout 30000`:
the synthetic socket closes, reconnects and reports an exit; saved exit/lost links
reload with distinct titles while browser assertions
check the exact title, unchanged URL/history and cleanup on leaving Sessions. No
production terminal is opened or stopped by these checks.

The Seed UI package 0.1.11 has no host callback for its memory-content read outcomes
or transcript paging state. Its exported host/client/provider interfaces were audited
on this run. Accurate content-read failure titles and external-server titles need a
cooperative package API; do not infer success solely from parent-directory metadata,
monkey-patch global fetch, or replace the package's editor with a reduced viewer.
Commander in-game/errors, Soniq internal navigation, these Seed states, remaining attachment/native-device
cases and original-PDF controls remain outside completed acceptance. See the run
report for deployed hosts and exact verification; keep the routine enabled.

## 2026-10-30 Commander Live perspectives and terminal state titles

Commander's two Live trainer cards now use independent `localSeat` and `remoteSeat`
parameters. A missing key follows the current match's candidate seat; an explicit
seat stays selected through direct links, reload, new tabs and Back/Forward. Missing
snapshots retain requested seats, while out-of-range selections show an error and
matching title. The single Commander/Cyberdeck history owner remains unchanged;
selecting a perspective does not start or control a game. Commander client-only
deployment keeps the hosted server and existing game connections running. Its
synthetic standalone and embedded navigation suite covers both cards.

Sessions now distinguish `Disconnected`, `Exited` and `Lost` in the document title.
The first is the browser attachment state; the latter two come from the durable
session record or an exit event. Reconnecting changes neither the URL nor browser
history and does not restart the process. Production-bundle tests cover these
states and title cleanup after leaving Sessions.

## 2026-10-31 Commander live-match panels

Commander's active room URL now selects its game menu, help dialog and chat with
`panel=menu|help|chat`. The in-game tactic workshop uses the existing
`tactics`, `tactic`, `version`, `history` and `editor` parameters. The
single Commander/Cyberdeck history owner restores these selections on direct
open, refresh, new tab and Back/Forward without replacing the board or
reconnecting to the current match. A panel link with no active match retains
the requested URL and shows an unavailable title/error. Links never send chat,
run a tactic, make a move or surrender.

The Commander source lives on Clipper; its client-only overlay and backup are
recorded in the latest Deck run report. Repeat the synthetic standalone and
embedded checks from the exact captured Commander source:
`CYBERDECK_UI=<Cyberdeck dist/ui> bunx playwright test --config navigation.config.ts`.
The game controls and lobby suites use their own disposable server. Installed
navigation can be checked with
`CYBERDECK_TEST_ORIGIN=<Cyberdeck loopback tunnel> CYBERDECK_PARENT_ORIGIN=https://probe.vicenti.net CYBERDECK_CHILD_TRANSPORT=<Commander loopback tunnel> CYBERDECK_TEST_TOKEN_HOST=clipper bun scripts/check-commander-navigation-live.ts`;
that checker blocks writes and game sockets.

The remaining gaps are the Commander per-view error matrix, Soniq internal
navigation, Seed memory-content and transcript outcome hooks, and the original
PDF/native/attachment cases listed above. A fresh browser can restore panel
selection only if the game service can resume that browser's live seat.

## 2026-11-01 Soniq Studio selections

Clipper's richer Soniq Studio now uses the generic embedded-navigation version 1
adapter for track, scene, bar, step, steps/piano editor and library visibility.
The child writes its own history only when opened standalone; inside Cyberdeck,
the parent owns each URL entry and title. Its route is `/studio` with omitted
defaults and zero-based scene/bar/step parameters. Invalid or missing selections
keep their link and show an honest title. The private child checks the exact
parent origin and source; restoring a link does not play audio or edit notes.
The Studio's `/studio` static fallback supports standalone fresh opens. A
read-only live check on Clipper exercised direct links, one entry, Back, reload
and retained iframe with no API writes or page errors, while the service PIDs
and stopped audio transport were preserved.

Soniq's source and tests are in Clipper's non-Git clean snapshot
`~/Code/Soniq-nav-20261101` and backed-up narrow overlay; see its
`docs/NAVIGATION.md` and the Deck run report for repeatable checks and rollback.
The remaining Soniq state is library query/category/source/page and selected
sample, project browsing and snapshot switches. Starlight's older Soniq
prototype remains separate; it has not received this Clipper UI overlay.


## 2026-11-04 Soniq projects and Commander read failures

Soniq's library navigation from November 2 is installed; its Projects dialog
and selected snapshot from the unfinished November 3 run are now reconciled,
extended and deployed on Clipper. `dialog=projects&snapshot=<id>` opens a
selected snapshot without loading it. The explicit **Load selected snapshot**
button performs that command. Loading, missing selections, denied reads and
unavailable lists have matching visible states and titles. Retry reads the same
selection without a history entry. Aborted responses cannot replace a reopened
view or retitle another primary view. The installed read-only check covers
parent history, reload/new tabs, missing snapshots, retry and locked deep links.
No production audio or project writes are used. An isolated real AudioContext
with a verified non-audible sink retains its owner across history and primary
views. Repeat from Clipper's exact `~/Code/Soniq-nav-20261104` snapshot:
`npm test` and `npm run format:check`; the unchanged lockfile's dependency audit
still reports 11 moderate advisories. `node scripts/check-project-navigation-live.mjs`
from installed Soniq checks the running service without API writes.

Commander's replay reads now name missing, denied, unavailable and invalid
content distinctly. Directory failures bind their title to the exact source,
filter and page; Refresh retries without navigation. Hidden or late directory
responses cannot rename a replay, workshop or another primary view. Standalone
and embedded production-bundle cases cover direct links, reload, new tabs,
Back/Forward, retry and title cleanup. The workshop test now waits for the
parent's shareable editor URL before capturing it for reload.

The exact Commander snapshot on Clipper is `~/Code/Commander-nav-20261104`.
Repeat `bun run build`, `bun run test` and
`CYBERDECK_UI=~/.cyberdeck/src/dist/ui bunx playwright test --config navigation.config.ts`;
set the same explicit parent-origin build list recorded with its rollback
package. `scripts/check-commander-errors-live.ts` checks installed assets through
the configured origin with synthetic child APIs and blocked game sockets:
`CYBERDECK_PARENT_ORIGIN=https://probe.vicenti.net CYBERDECK_CHILD_TRANSPORT=http://127.0.0.1:4319 bun scripts/check-commander-errors-live.ts`.
No real account, match or command is created by that checker.

Both hosted apps are shared by every Cyberdeck instance. Their narrow source
packages and rollback backups are recorded in the Deck run report. Commander
activates only its client entrypoint and retains old chunks for open tabs;
Cyberdeck, Commander, Soniq, kiosk and terminal processes are not restarted.
Remaining acceptance includes Seed memory-content/external/transcript outcome
hooks, the rest of Commander's error matrix/live remote resumption, and the
native/attachment/original-file boundaries recorded above. Keep the routine
enabled until those cases are resolved.


## 2026-11-04 Steam library reads and restored Starlight UI

PC-game links keep their selected `steam` ID when a library read fails. Loading,
denied/unavailable reads, unsupported machines, missing games and invalid payloads
have visible, recoverable states and matching titles. Retry keeps the same URL
and history; a focus refresh cancels the older request, ordinary polls do not
overlap, and a stale 401 cannot lock newer content. Existing library/session data
remains mounted while a refresh fails. No link starts, stops or downloads a game.

`bun test tests/steam-navigation.test.ts --timeout 30000` uses synthetic Steam
lists and blocks commands and external artwork. It covers direct links, refresh,
new tabs, history, error recovery, stale reads, title cleanup and authentication.
The same seven cases pass against the exact Botical compiler tree, preserving
its distinct Term/voice overlay. The prebuilt installer fingerprints every source
input, backs up source/UI, keeps old chunks, and atomically activates the new
entrypoint without restarting services.

Starlight was reachable but served HTTP 404 because its October 31 build had left
no `dist/ui/index.html` or asset chunks. Its source matches the other current
hosts exactly. The deployment backs up its remaining assets and explicitly
records the absent entrypoint before restoring the verified build. Recovery and
rollback were rehearsed with isolated files before installation. All seven hosts
now pass the installed check, with daemon PIDs and managed session records
preserved. No hosts remain pending for this overlay.

Repeat installed checks with `bun scripts/check-steam-navigation-live.ts`;
`CYBERDECK_TEST_ORIGIN` selects a loopback tunnel and
`CYBERDECK_TEST_TOKEN_HOST` reads that host's token in process over SSH. All
Steam responses in this checker are browser fixtures; it blocks commands and
sockets, never reaches a Steam server, and leaves active clients untouched.

The existing HLS end-to-end fixture now scopes its selectors to the visible
Editor document. Earlier videos stay mounted intentionally; a selector matching
the old player waited until the short HLS clip advanced back to it, then read
its direct-playback status. The failure reproduces on the pre-change UI. Both
direct and HLS video cases pass with the selected document explicitly checked;
playback behavior is unchanged.


## 2026-11-05 listening room and Studio navigation

Music catalog failures distinguish denied access, content unavailable to the app,
rate limits and other read errors without substituting a previous shelf. Retry
keeps the exact URL and history position. Pages beyond an exhausted listing show
**Music page not found**. Route cleanup invalidates pending reads when leaving the
view. Saved-recording IDs survive the tab-local, state-verified Spotify OAuth
continuation; codes and tokens remain excluded. The visualizer scrolls with the
catalog so it cannot cover track navigation menus.

`bun test tests/spotify-e2e.test.ts tests/spotify.test.ts tests/music.test.ts --timeout 30000`
checks catalog/recording OAuth restoration, fresh tabs, reload/history, late reads,
error retry, unavailable pages, title cleanup and retained playback. The recorder
fixture uses original generated PCM, a verified silent AudioContext sink, and its
actual media clock; it never contacts Spotify or uses protected audio. Browser
tests are muted and allow normal user playback in production. Run browser suites
separately from production builds on shared hosts. `CYBERDECK_TEST_UI` selects an
exact captured build; `CYBERDECK_TEST_ORIGIN` checks installed loopback assets.
All application/Spotify APIs in this suite are intercepted fixtures, including
archive writes, so installed verification does not mutate production data.

Soniq's selected IDs remain in the URL when another client changes the project;
valid selections pick up new names and missing selections remain honest errors.
Load/import resets apply only to their originating navigation generation. A later
selection, including a round trip back to the same URL, wins. Invalid-link recovery
uses the existing adapter and retains the iframe. New standalone and embedded
regressions run on desktop and mobile; prior audio-owner continuity checks remain.
The current Deck report records exact source overlays, backups and pending hosts.
Seed content/transcript outcome hooks, residual Commander errors, Soniq piano-roll
octave range and native/device boundaries still prevent app-wide acceptance.


## 2026-11-06 Studio octaves, Commander read states and Seed content outcomes

Soniq's `octave` (0–8, default 4 omitted) now identifies the piano roll's twelve
visible keys. Its buttons, title, reload, fresh tabs and Back/Forward agree in
standalone and embedded views. The range remains selected when switching editors.
Invalid values retain their URL and show an error. Silent real-AudioContext tests
retain the same audio owner while navigating octaves, dialogs and primary views.

Commander workshop Account, tactic-library, version/history and run-list reads
now have accurate denied/missing/unavailable titles and read-only retry. Account
content does not depend on the tactic library; a failed run listing cannot look
like an empty successful result. Hidden list/version reads abort. Training summary,
live, worker-log and experiment reads also report their actual failure state;
retry retains the URL, history position and previously loaded content. Delayed
worker reads cannot rename a newer selection. The installed checker is
`scripts/check-commander-errors-live.ts`; all child APIs and game sockets are
fixtures, and only installed assets cross the private transport.

Cyberdeck pins an optional `SeedAgentsHost.onReadOutcome` extension to the published
`@seed-hypermedia/agents-ui` 0.1.11 through Bun's tracked `patchedDependencies`. The
small patch observes the memory query's rendered success/error state. It does not
replace the transport, add a content read, change signing or modify server trust.
`ui/lib/seed-read-outcome.ts` accepts only outcomes for the current host, account,
server, agent and file. It makes failed content reads override successful directory
metadata, while later files/nodes and primary views retain their own titles. The
existing metadata resolver still names successful files. Install with
`bun install --frozen-lockfile` before typecheck/build; keep the patch on dependency
upgrades until the same optional API is available upstream.

`bun test tests/seed-titles-browser.test.ts tests/seed-navigation.test.ts tests/navigation-browser.test.ts --timeout 30000`
uses the real patched Seed UI with synthetic signed read-only responses.
`CYBERDECK_TEST_UI` selects an exact local build; `CYBERDECK_TEST_ORIGIN` loads only
installed assets over a loopback tunnel. All Seed and Cyberdeck API responses are
local fixtures. No production identity signs, agent is messaged or session created.

Remaining: Seed transcript pagination/selection and transcript outcome hooks,
external-server entity names, deeper Commander malformed-payload and match/decision
retry cases, remote-seat fresh-browser availability, and the native/attachment/
original-viewer boundaries documented above. Starlight rollout status and exact
rollback locations are in the current Deck report. App-wide acceptance remains
incomplete; the routine stays enabled.


## 2026-11-07: Seed displayed reads and transcript content

Seed titles now follow the queries already displayed by the published UI: agents,
sessions, runs, triggers, session lists and memory directory/content outcomes.
Cyberdeck no longer sends separate title-only metadata requests. This also names
URL-supplied external-server content without adding signatures or changing the
existing signing/proxy boundary. Failed reads win over stale successful metadata;
callback ownership includes the signing host/account, server and entity.

The pinned optional host API remains a Bun patch on agents-ui 0.1.11. `routeUrl`
supplies canonical Cyberdeck session/message share links with the node retained.
`onReadOutcome` reports existing rendered queries; it performs no transport work.
Keep the patch through upgrades until upstream provides these APIs.

Nested session routes accept `panel=prompt` for the current system prompt and
`event=<message-id>[&panel=message]` for a selected message or its details dialog.
Back/Forward, refresh and a fresh tab restore these views. The Sessions host
uses the same `panel`/`event` state on `#/term?session=seed-<id>` and retains its
transcript owner. An absent message keeps
its link and shows an honest missing-content state/title. Transcript queries,
composer and streaming subscriptions remain mounted during these route changes;
opening a panel does not re-read a transcript, send a message or create a session.

Agent session lists use `pages=<2..100>` for the number of loaded pages. Back
collapses cached results, Forward restores them, and fresh links load the necessary
cursor pages in order. Invalid/default counts are removed with replace; exhausted
counts replace with the actual last page. Failed pages retain earlier results and
retry in place. Delayed pages cannot rename a later entity, node or primary view.

Repeat: `bun run typecheck`, `bun run build`, then
`bun test tests/seed-titles-browser.test.ts tests/seed-navigation.test.ts --timeout 30000`.
The production bundle and actual pinned dependency are driven in Chromium with
synthetic signed read responses. `CYBERDECK_TEST_UI=<exact dist/ui>` selects a
captured compiler tree; `CYBERDECK_TEST_ORIGIN=<loopback tunnel>` loads installed
assets while all API and signing responses remain fixtures.

Remaining acceptance: other Seed list/search/disclosure and attachment detail
states, full-transcript history outside the package's returned event window,
Commander deep malformed-payload/match/decision retry and remote-seat cases,
native devices/attachments and original-PDF viewer controls. These are separate
from today's completed Seed slice. The current Deck report records fleet receipts,
rollback paths and any pending hosts; do not infer app-wide completion here.

## 2026-11-08: Recorded tool inspectors and full payloads

Seed session routes now restore `panel=tool&tool=<call-id>` in the actual published
UI. `event` canonicalizes with replace to the displayed row containing that tool,
including grouped/collapsed thinking rows. Ordinary, status and continuation tool
inspectors use one dialog owner at the session root; continuation handoff details
retain their existing presentation. Missing calls retain honest links and errors.
These selections never execute a tool or follow a continuation automatically.

`full=input|output|both` selects recorded full payload reads for truncated content.
Each selection pushes once; Back restores the truncated version, Forward uses the
cached full read, and reload/new tabs read the same selected data. Non-truncated
and malformed selections normalize with replace. The existing signed
`GetSessionEvent` API supplies content; links cannot supply an arbitrary sequence.
Responses must match the session, sequence, event type and tool call. Missing,
denied, unavailable and malformed reads have matching views/titles and retry
without changing history. No title-only request is added.

Sessions uses the same state as top-level `panel`, `event`, `tool`, and `full`
parameters on `#/term?session=seed-<id>`, retaining its machine and filter. Both
hosts keep the transcript, composer and subscription owners mounted during
inspector/history changes. Late payload success/failure cannot rename another
call, session, machine, primary view or locked screen. Existing iframe bridges,
playback, terminals and games are unchanged.

Repeat `bun run typecheck`, `bun run build`, then
`bun test tests/seed-titles-browser.test.ts tests/seed-navigation.test.ts tests/term-navigation.test.ts --timeout 30000`.
The nine added browser cases use the production bundle, real pinned dependency
and synthetic read-only signed responses. `CYBERDECK_TEST_UI` selects an exact
artifact; `CYBERDECK_TEST_ORIGIN` loads installed assets through loopback while
all API/signing responses remain fixtures. Keep the agents-ui 0.1.11 Bun patch
through upgrades until the upstream host API supports the same behavior.

Remaining acceptance: Seed global/server list/search/disclosure, attachment
read/detail state and older-message history; Commander's deeper malformed/match/
decision retry and remote-seat matrix; native/device and original-file viewer
boundaries. This slice does not complete the routine. Fleet receipts, rollback
paths and any pending hosts are in today's Deck report.


## 2026-11-09: Global/server session lists and expanded parents

The global Seed list and individual server lists now use `pages=<2..100>` for
loaded cursor rounds. Each round reads every server that still has another page,
waits for those displayed reads, and deduplicates session identities per server.
“Load more sessions” pushes one entry; Back hides later cached rounds and Forward
restores them. Fresh links and refresh reconstruct the cursors in order. Invalid
or default counts normalize with replace; exhausted lists replace with the actual
last round. Failed later pages retain earlier rows and retry in place. Malformed
responses and repeated cursors produce a visible, retryable failure.

Global, server and agent session lists accept repeated `child=` selections,
encoded JSON `[server, parent-session-id]` pairs. `@host` identifies the selected
node's configured server without storing the browser's current proxy origin.
Selections are bounded, sorted and deduplicated. Only matching rendered parent
rows can expand or read child sessions; a link cannot introduce another server
or fetch an arbitrary parent. Missing parents keep their URLs and show an honest
error. A known parent whose child count has become zero still restores its selected
empty disclosure. Expanded children do not send a message, create a session or follow a run.

Titles observe the displayed lists and child reads, including loading, denied,
missing, unavailable and malformed outcomes. Independent expanded parents retain
independent failures. Ownership includes the signing host/account, server,
list/agent, page count and parent selection, so a delayed response cannot rename
Back, another page/node/view or the authentication screen. Child-list retries are
explicit; a swallowed published-package retry option is corrected. The list and
composer remain mounted during URL/history changes.

There is no dedicated search field on the published global/server lists. Model
and account/resource pickers are editable form controls; this change adds no new
search feature. Server account/provider read dialogs and their nested selections
need separate route ownership. Remaining Seed navigation also includes transcript/
thinking-group and other read disclosures, attachment details/errors, and selected messages
outside the returned event window. Commander deep read/decision failures and
remote seats, plus native/device/original-file boundaries, remain separate.

Repeat `bun run typecheck`, `bun run build`, then
`bun test tests/seed-titles-browser.test.ts tests/seed-navigation.test.ts tests/term-navigation.test.ts --timeout 30000`.
The actual pinned package and production UI run against synthetic signed reads;
`CYBERDECK_TEST_UI` selects an exact build and `CYBERDECK_TEST_ORIGIN` loads installed
assets through loopback. API/signature data stays synthetic. Keep the Bun patch
until the upstream route and host APIs provide this behavior. Today's Deck report
records exact artifacts, fleet backups, preservation checks and pending hosts.


## 2026-11-10: Server account/provider read dialogs

Seed server routes accept `dialog=accounts|providers` inside `r=server?url=…`.
Both server-page buttons and global server-menu shortcuts enter these canonical
routes. Opening or closing a dialog pushes once; Back/Forward, refresh and a fresh
tab restore the same server, dialog and signing node. Server list/page/disclosure
state remains in the route when opening from that list. The underlying list,
composer and subscriptions retain their owners during dialog navigation.

Titles observe the displayed signed ListModelProviders or ListSigningIdentities
read. Loading, missing, denied, unavailable and malformed outcomes have matching
content and titles. Empty lists appear only after a successful read. Explicit
retry uses the same URL and history entry. Late replies cannot rename a different
dialog, server, signing node, primary view or authentication screen. The pinned
package validates list shapes before rendering, and the host never makes a second
request solely for a title.

The published 0.1.11 dialogs have editable account rows and provider/add/import/
delete/sign-in forms, but no separate read-only account/provider detail or model
catalog disclosure. Those forms, drafts, credentials and confirmations remain
local; opening a URL does not submit, authenticate, import, delete or rename.
Reloading an Add provider form restores its parent providers list.

Repeat `bun run typecheck`, `bun run build`, then
`bun test tests/seed-titles-browser.test.ts tests/seed-navigation.test.ts tests/term-navigation.test.ts --timeout 30000`.
Browser tests drive the real pinned package and production bundle with synthetic
signed reads; `CYBERDECK_TEST_UI` selects an exact artifact and
`CYBERDECK_TEST_ORIGIN` loads installed assets through a loopback tunnel. All API
and signing responses remain fixtures. Keep the Bun patch pinned through upgrades.

Remaining Seed coverage includes transcript/thinking and other read disclosures,
attachment details/errors and selected messages outside the returned event
window. Commander deep failures/remote seats and native/device/original-file
boundaries remain separate. The current Deck report records exact artifacts,
rollback paths, preservation evidence and the concrete pending-host list.


### Expanded transcript tool groups

Session routes accept repeated `thinking=<first-recorded-tool-call-id>` values.
Selections are sorted, deduplicated, bounded to 100 groups/512 characters per ID,
and reject empty or control-character values. Seed stores them inside `r`; Sessions
uses the same repeated top-level key while retaining `session`, `node` and `filter`.
Expansion/collapse pushes once, and history restores the exact rendered groups
without replacing the transcript/composer or rereading a session. Refresh and a
fresh tab restore the same groups. Compact embedded chats retain local behavior.

Missing groups retain their link and show a matching error/title without fetching
an arbitrary event. Titles describe expanded groups while a modal's content owns
its own title. Opening inspectors retains expansion; message share links preserve
it and update after later toggles. Delayed transcripts cannot rename another
session/node/view or the locked screen. Other run/plan and read disclosures,
attachments and selected messages outside the returned event window remain open.

### Recorded message Context popovers

`panel=context&event=<message-id>` restores the recorded context that accompanied
a user message in Seed and Sessions. The existing popover retains its presentation;
its open/close state now pushes one entry and restores through refresh/new tabs
and history. Closing retains the message anchor. The selected node, Sessions
filter, transcript/composer and subscriptions survive these transitions.

Only context present in the displayed transcript can open. A missing message,
a message without context, or a system/assistant row keeps the requested URL and
shows a matching Context not found title/error without issuing an arbitrary event
read. A context panel without an event canonicalizes with replace. Late transcript
results cannot reopen a previous context or rename another session/node/view or
the locked screen. No current window is inspected, no context is captured, and no
message is sent when following these links. Tests use recorded synthetic lines.


Pointer dismissal of Context waits for the same click's host navigation. A primary
view or another message selection writes one entry and Back restores the open
popover. A plain outside click writes one close, while Escape/focus behavior and
compact nonnavigable embeds retain their normal behavior. Pending click handlers
are removed when their route owner closes or unmounts; lock cannot retain them.


### Commander match and decision archive reads

Clipper's current Commander source was captured separately from its serving
`~/.commander/web/client` installation. The untouched captured source rebuilt to
exactly the serving entrypoint with its existing trusted parent origins. The
verified four-file source overlay adds schema/identity checks for match metadata
and decision pages, read-only Retry match/Retry decisions controls and exact
loading/error titles. Rows must match their requested seat and page sequence;
malformed boards and outputs cannot crash the selected inspector. Retry preserves
its URL, history position and mounted owner. Explicit replay verification remains
a command and never runs from a URL or retry.

Standalone, Cyberdeck-embedded and protected Probe-parent fixtures cover missing,
denied, unavailable, malformed and non-JSON data, recovery, reload, stable owners,
page/perspective races and failures after hiding the inspector. The actual serving
assets can be selected with `COMMANDER_UI=~/.commander/web/client` in Commander's
navigation suite. Cyberdeck's `scripts/check-commander-errors-live.ts` now also
checks these installed error/retry paths over private loopback transports, with
synthetic child APIs and all game connections blocked. No production account,
match or order is created by the checks. Server and worker processes are retained.

Remaining acceptance: Seed workflow tool/source/activity/error and other read
disclosures, attachment details/errors and selected messages outside the returned
event window; other Commander malformed-payload and independent remote-seat
availability cases; native/device and original-file viewer boundaries. Starlight
must receive/reconcile the still-pending fleet overlay when it becomes reachable.

## 2026-11-11: Seed run Code and Activity disclosures

Seed run URLs now restore `code=1`, `activity=1`, and repeated `entry=<run-id:seq>`
inside the nested `r=run/<id>?…` route. Entry ids are deduplicated, sorted, bounded
at 100 and validated with the existing recorded-selection limits; selecting an
entry also opens Activity. Closing Activity clears its entry selections in the
same transition. Code and Activity can be open together. Each toggle adds one
history entry; Back/Forward retains the run page and existing subscription.
New tabs and refresh restore the server, signer node and selected disclosures.
Opening a link reads recorded content and never executes or cancels a run.

Titles observe the displayed run and disclosure state, including missing source,
read failures and activity that has not arrived. The live journal stream has no
completion marker: absent selected entries remain explicitly waiting instead of
being reported as missing. Historical journal availability and subscription
failure diagnostics remain an acceptance limitation. No extra journal request
or subscription is created for navigation or titles.

The actual patched package is covered by `tests/seed-titles-browser.test.ts`:
direct/reload/fresh-tab links, node selection, history/retained DOM, canonical
flags and bounded entries, unavailable source, read failures, delayed reads,
missing stream entries and lock cleanup. Other workflow tool/error/plan
selections, transcript attachments and older-window messages remain open;
Commander malformed/read-disclosure/live-seat and native/original-file cases
also remain. Keep the routine enabled until the full acceptance matrix passes.


## 2026-11-14: Seed run tool-list and error selections

Nested run routes accept `calls=open|closed` and `error=<run-id>`. The error can
belong to the displayed run or a descendant in its plan. Empty, oversized or
control-character selections are removed; duplicate singleton parameters use the
first value. Unknown error IDs stay in the URL with a missing-content state.
Explicit tool-list state survives journal updates; omitting it keeps Seed’s
existing automatic sizing. A selected empty tool list remains waiting because
the journal protocol has no completion marker.

The existing error popover and Tool calls control each push one transition;
Escape/outside dismissal clears the error selection. Back/Forward, refresh and
new tabs restore the same signer node, server and disclosures. The run graph and
journal remain mounted, with no repeated read or subscription from URL changes.
Other embedded transcript graphs retain local behavior until separately covered.

Error titles observe the displayed root and graph reads. Child graph loading,
denied/unavailable/malformed reads, missing selections and retry keep the requested
URL; a late response cannot reopen a closed selection or own another node/title.
Graph responses validate the selected root and basic entry shape. No run command,
resume, cancel, message or download is issued when opening these links.

Repeat: build, then `bun test tests/seed-titles-browser.test.ts --test-name-pattern
'Seed run selection' --timeout 30000`. The ten new Chromium cases include direct
links, reload/new tabs, history and retained owners, request/subscription counts,
canonical invalid links, graph failures/retry, delayed owner changes, lock cleanup,
and phone/desktop error-popover bounds. `CYBERDECK_TEST_ORIGIN` runs the same
read-only fixtures against installed assets through loopback SSH tunnels.

Remaining coverage: run tool inspectors/details and other transcript/workflow
plan disclosures, attachments/errors and older-message windows; Commander deep
read/live-seat cases; native/device/original-file boundaries. Journal availability
and subscription failures still need diagnostics. App-wide acceptance remains open.


## 2026-11-14: Storage volume restoration and read ownership

Storage is a new primary view added since the preceding inventory. Its canonical
URL is `#/storage?filesystem=<device-or-pool>&mount=<mount>&node=<paired-id-or-self>`.
Both volume identity fields must agree; a missing item never falls back to a
same-mount or same-device volume. Default and duplicate singleton parameters
replace in place, and absent/invalid selections keep useful states without disk
reads. Filesystem and mount strings preserve encoded spaces, slashes and query
characters. Unknown and offline peers are never probed by this view.

Each read/error belongs to the exact node and effect generation. Node changes,
retry, Back/Forward and leaving the view discard late completions. A newer poll
wins over an older request. A failed refresh retains the last reading with a
visible warning, accurate unavailable title and explicit retry; links never run
a rescan or cleanup. Peer reads wait for successful paired-node discovery; fleet
lookup failures can retry at the same link. Only an active serving-node 401 locks
the app. Other nodes' denials and late local denials cannot lock the active node.

`tests/storage-navigation.test.ts` covers the exact production bundle with nine
read-only Chromium cases: encoded direct/reload/new-tab/history links; canonical
and invalid URLs; missing/denied/unavailable/malformed reads and retry; delayed
node/view transitions; overlapping poll ordering and retained readings; local
versus peer authentication; paired-node discovery; legacy daemon compatibility; and phone/desktop error states.
Repeat after building with `bun test tests/storage-navigation.test.ts --timeout
30000`. `CYBERDECK_TEST_ORIGIN` selects installed assets over private loopback SSH.


On an endpoint-only 404, Storage reads the same node’s existing dashboard disk
snapshot. Botical’s long-running daemon requires this compatibility path. It
uses the same validation, owner and authentication guards; a 401/403/503 never
triggers a dashboard fallback, and navigation never restarts the daemon.


## 2026-11-15 recorded transcript details

`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'recorded tool detail|recorded workflow' --timeout 30000`
exercises the current published Seed UI in both route adapters. The fixture rejects
non-read actions. `CYBERDECK_TEST_UI` selects an exact frozen build;
`CYBERDECK_TEST_ORIGIN` selects an installed private UI while APIs remain synthetic.
The full regression gate is `bun test tests --timeout 30000` after typecheck/build.

The unfinished November 13 detail work was recovered selectively onto November
14 main; its run-error and Tool calls navigation remains intact. The patch targets
agents-ui 0.1.11. Generate package diffs with `git diff --no-index` against the raw
published package: Python `splitlines()` treats literal Unicode separators in the
bundle as extra lines and produces incorrect patch offsets. A disposable frozen
install must reproduce all three patched dependency files byte for byte before
shipping. Never replace this pinned patch with the unfinished older-worktree copy.


Continuation handoff checks:
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'handoff summaries|handoff summary|handoff projection|handoff malformed|handoff message|handoff late' --timeout 30000`.
These exercise incoming/outgoing summaries, full projection dialogs, direct/reload/
new-tab/history links, canonical bounds, missing selections, retained owners and
late denied reads across signer and lock changes. The fixture records both run and
session subscriptions and rejects message/session mutations. Original-source/native
file opening, attachment previews and nested standalone run details remain pending.


## 2026-11-16: Standalone run tool details and input/output inspectors

Nested `r=run/<id>` routes accept repeated `detail=<recorded-tool-id>` and a
single `tool=<recorded-tool-id>`. IDs use the existing journal identity
`wf-<owning-run-id>:<call-sequence>`; reserved characters are encoded normally.
Selections are sorted, deduplicated and bounded at 100 details/512 characters
per ID. Invalid values replace in place. Details imply `calls=open`; collapsing
the tool list clears its details in the same transition. Input/output is a
single inspector, independent of tool-list expansion. Its selection takes
precedence over the error popover, so direct links canonicalize to one modal.

Direct opens, reload/new tabs and Back/Forward retain the signer node and
selected server. Explicit opens/closes push once. URL changes retain the mounted
run graph and journal subscription without repeating the root/graph reads.
Titles describe the displayed inspector before background disclosures, and
workflow detail reads own their loading, denied, missing, unavailable and
malformed outcomes. Retry keeps the same URL and never executes a workflow.
Late results cannot name a different run, node, selection or locked view.

Only tools recorded in the displayed run or its known descendants can render.
Unknown selections remain visible as waiting, with no arbitrary tool/event read.
If the graph read fails before resolving a selection, the same URL offers a
read-only retry. The journal protocol still has no completion marker, so this
slice does not claim historical availability or distinguish every absent tool
from one that has not arrived. Subscription failure diagnostics, deeper nested
plan/activity controls, attachment/original-file and older-message windows,
Commander/live-seat and native/device cases remain pending.

Repeat after typecheck/build:
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed standalone run tools' --timeout 30000`.
The production UI and actual pinned package use synthetic read-only signed
responses. The fixture rejects mutations and covers reserved descendant IDs,
external servers, direct/reload/new-tab/history restoration, normalization and
limits, retained owners/read counts, loading/failures/retry, late reads and lock,
and phone/desktop dialog bounds. `CYBERDECK_TEST_ORIGIN` selects private installed
assets; `CYBERDECK_NAV_SHOTS` saves settled screenshots. Keep the agents-ui
0.1.11 patch and verify byte parity from a disposable frozen install.


### Recorded trigger context

Session routes and the Sessions adapter accept repeated
`trigger-context=activity|instructions|prompt` selections. Only these three
values are valid; duplicate/default/unsupported values replace in place. The
recorded firing in the selected session owns the content. A missing firing,
prompt or instructions retains an honest missing-context URL/title. A link never
fires or enables a trigger or reads a different firing.

Each existing disclosure pushes once and restores through reload/new tabs and
history, retaining node, Sessions filter, transcript, draft and subscription.
Message-share links include the current selections. Titles describe the selected
recorded fields and trigger; the displayed transcript read owns unavailable or
denied states, with retry at the same URL. Late reads cannot publish another
node/session's content or replace Locked. Compact nonnavigable chat embeds keep
their local disclosures.

Repeat after building: `bun test tests/seed-titles-browser.test.ts
--test-name-pattern 'recorded trigger context' --timeout 30000`. The same synthetic
read-only fixture supports installed assets through `CYBERDECK_TEST_ORIGIN` and
settled screenshots through `CYBERDECK_NAV_SHOTS`. Broader journal, nested plan,
attachment/older-window, Commander/live-seat and native/original-file acceptance
remains open; this delivery does not disable the routine.


## 2026-11-17: Standalone Seed run update failures

The existing run URL remains authoritative when its journal subscription fails.
Socket interruptions, explicit server errors, signing failures, invalid messages
and a missing subscription acknowledgement after 15 seconds now show a visible
interruption and an owned failure title. Retry reconnects only that read-only
subscription, retains recorded content and the graph, and shows a reconnecting
state. A matching subscription acknowledgement restores ordinary titles; an
unrelated acknowledgement cannot clear the error. Automatic reconnection stays
active. Neither retry nor reconnect writes history, executes a run, fetches an
arbitrary selected tool, or restarts a transcript/session.

Callbacks are bound to the server, signer, root and connection attempt, including
async message decoding and signing. A previous connection cannot rename another
run, node, view or Locked. Query edits and Back/Forward retain the current stream;
explicit retry adds exactly one replacement subscription without another graph
read. Authentication and primary run failures retain title precedence.

Repeat after building: `bun test tests/seed-titles-browser.test.ts
--test-name-pattern 'Seed run journal' --timeout 30000`. These production-bundle
Chromium cases use synthetic read-only subscriptions and signing, including
external-server/signing-node ownership, direct/reload/new-tab/history links,
timeout, interruption/recovery, retained records and lock cleanup.
`CYBERDECK_TEST_ORIGIN` selects private installed assets and
`CYBERDECK_NAV_SHOTS` records phone/desktop screenshots under both color settings.
Keep the pinned agents-ui 0.1.11 patch and check fresh frozen dependency parity.

Historical replay still has no completion marker; an absent selected tool on a
healthy stream remains waiting rather than falsely missing. Inline transcript
subscription diagnostics, deeper nested plan/activity controls, attachments,
older-message windows, Commander/live-seat and native/original-file boundaries
remain open. This slice does not complete overall navigation acceptance.


## 2026-11-18: Inline run-card tool lists

Session URLs accept repeated `inline-calls=open:<run-id>` or
`inline-calls=closed:<run-id>` values. Seed carries them inside its nested `r`
path; Sessions carries them alongside `session=seed-<id>`. Values are bounded
to 100 distinct recorded runs, with IDs of at most 512 characters and no
control characters. Serialization sorts by run ID, removes duplicates and
invalid values, and resolves conflicting states to open. Omitting a selection
retains the existing automatic list sizing. The list control is disabled when
another selection would exceed the bound.

Each card updates one URL entry; Back/Forward, refresh, fresh tabs and recorded
message-share links preserve all selected lists and the signing node. Explicit
selection reveals the list on historical completed cards, whose default view
continues to show the completed plan. Navigation retains the existing
transcript, composer, graph and journal subscriptions. Opening a list never
executes a tool, cancels a run or creates a session. Phone disclosure controls
and selected-read Retry buttons have a verified minimum height of 44 pixels.

Titles observe the authenticated session run list and selected card read.
Loading, missing, denied, unavailable, malformed and mismatched-owner responses
keep the URL and show honest states; read-only Retry changes no history. A
selected card returned for another session cannot supply content or start a
journal subscription. Late reads are scoped to the server, signer, session and
selected run, and cannot rename a new node, view or locked screen.

Repeat the affected production-bundle fixtures with
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed inline run' --timeout 30000`.
`CYBERDECK_NAV_SHOTS` saves phone/desktop screenshots under both color
preferences. Fixture servers reject mutation requests. Installed-asset mode
uses `CYBERDECK_TEST_ORIGIN` with a private loopback tunnel.

Remaining inline owners include nested tool details/input-output inspectors,
error popovers and deeper plan disclosures. Empty journal lists still cannot
distinguish an incomplete replay from an empty historical journal; inline
stream diagnostics/retry and an authoritative replay-completion protocol remain
separate work. These limitations keep the routine enabled.


## 2026-11-19: Inline recorded-tool details and errors

Seed and Sessions accept repeated `inline-detail=<JSON [card-run-id,tool-id]>`
values, a single `inline-tool=<JSON [card-run-id,tool-id]>` input/output inspector,
and a single `inline-error=<JSON [card-run-id,error-run-id]>` popover. JSON tuples
keep punctuation in either ID unambiguous. URLSearchParams supplies the outer
encoding. Each ID is nonempty, at most 512 characters and has no control
characters; details are sorted, deduplicated and bounded to 100. Invalid values
are dropped with replace. A transcript panel takes precedence over an inline
inspector or error; an inline inspector takes precedence over an error. A link
never opens competing dialogs or executes a recorded tool. An incomplete or invalid
transcript panel cannot discard a valid inline selection; both adapters resolve
the same canonical owner.

Details can select multiple cards independently. A selected detail opens its
containing Tool calls list, including on completed cards; a conflicting explicit
`closed` selection canonicalizes to `open`. Closing a list clears only that
card's details in one transition. Opening/closing an inspector or error writes
once, and Back/Forward restores it. Pointer dismissal waits for the original
click's navigation, so leaving an open error popover adds no intermediate close
entry. Error triggers are native keyboard-operable buttons. Recorded message
shares retain expanded details and signing-node context.

Each card owns only tools in its root/descendant graph. The session run-list and
card reads also own these new selections, so their loading, denied, missing,
unavailable and mismatched-owner states retain the URL and title. Graph failures
and selected nested workflow reads offer read-only Retry at that same URL.
Read outcomes are bound to the current signer, server, session, card and selected
tool; late replies cannot rename another node, view, selection or locked screen.
The transcript, composer, graph reads and subscriptions remain mounted through
query/history edits. Phone detail, inspector, popover and retry controls meet
44 pixels; visual checks wait for dialog entrance animations to finish.

Repeat the affected production-bundle Chromium fixtures with
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed inline (tools|errors)' --timeout 30000`.
`CYBERDECK_NAV_SHOTS` saves phone/desktop screenshots under both color preferences.
The fixtures forbid agent mutations. Installed assets use
`CYBERDECK_TEST_ORIGIN` through private loopback tunnels.

Historical journal replay still has no completion marker. A selected tool which
has not arrived remains visibly waiting, retaining its inspector and URL, rather
than claiming it is absent. This does not finish inline stream diagnostics,
independent deeper workflow/plan/activity disclosures, older root-run/message
windows, attachments, Commander/live-seat or native/original-file coverage.
The ordinary root-run list retains its existing 50-run window; selected older roots now restore separately (November 20).


Selected inline reads also reveal their content in the transcript viewport after
its initial bottom reset. A selected read failure remains visible on phones.
Restoration pauses automatic following so later journal updates cannot hide the
selection. Manual wheel/touch/pointer/keyboard activity cancels pending reveal;
transcript panels and explicit message anchors retain their own precedence.
No focus, URL, history, transcript read or subscription changes are required.


## 2026-11-20: Selected older run cards

`inline-calls`, `inline-detail`, `inline-tool` and `inline-error` can identify
root cards beyond the latest 50 session runs. Absence from that recent window
no longer means the card is missing. Once the session and its run listing are
read successfully, the UI reads only the selected missing roots with `GetRun`.
Each response must match the selected ID, session, owning account, root identity and
root depth, with valid recorded content and timestamps. Foreign-session,
foreign-account and child-run responses never open a graph, tool inspector or
journal. The owning account comes from the displayed session; an authorized
collaborator can sign with a different identity. Missing/denied/unavailable/invalid
outcomes retain the requested URL,
show the matching title and offer read-only Retry without another transcript
or session-list request.

Recovered roots appear in transcript order alongside the ordinary run cards.
Both completed and still-live older roots retain their recorded tool lists,
details, input/output inspectors and root/descendant error selections. They do
not replace the latest run's pinned card. The mounted session retains recovered
cards when a disclosure closes, so Back/Forward and reopening use the same
journal owners and preserve the real Seed composer. Once its final URL selection
is removed, an older card is hidden; the visible transcript and activity match a
fresh open of that URL. Retained background owners cannot change the latest
pinned card or message timing. The current selection's
loading-to-content transition reveals the restored card. Late formatted content
and editor layout changes keep the selected read visible until manual scrolling;
subsequent journal changes preserve that reading position. New tabs and reload reconstruct from the URL
with the correct server and signing node. No URL executes a run or sends a
message.

Repeat after building: `bun test tests/seed-titles-browser.test.ts
--test-name-pattern 'Seed older run' --timeout 30000`. These production-bundle
Chromium fixtures use an actual 50-root recent window, mutation-rejecting
synthetic signatures and records, separate node/server owners, delayed reads,
foreign and malformed identities, real editor drafts, authentication lock,
phone/desktop sizing and both color preferences. Fleet source/assets, rollback
and private installed-bundle evidence are in the dated Deck run report.

The ordinary run list has not become an unbounded archive browser. Older
message/event windows, authoritative journal replay completion, inline stream
health, deeper independent plan/activity states, attachments, Commander/live
seats and native/original-file cases remain open. Overall acceptance is incomplete.

## 2026-11-22: Inline run update interruptions

Seed and Sessions now expose the existing run-journal connection state on inline
cards. Saved `inline-calls`, `inline-detail`, `inline-tool` and `inline-error`
links retain their canonical URL when signing, subscription, socket or malformed
message failures interrupt the read. A missing acknowledgement times out; it no
longer leaves selected tools waiting indefinitely after a known failure.

The selected inspector or error popover contains its own **Retry** control;
otherwise the notice appears on the card. Retry reconnects only that root's
journal and retains recorded tools, card/transcript/composer ownership and all
other subscriptions. Reconnect and recovery do not write history, reread the
session/graph or execute a run. Empty failed lists describe the interruption;
previously received content remains available. Multiple selected roots keep
independent interruption/retry outcomes. Titles bind the session, root, server
and signing identity; hidden recovered cards and late prior-node responses
cannot rename a cleared URL, another view or a locked application.

Repeat: `bun run typecheck`, `bun run build`, then
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed inline journal' --timeout 30000`.
The real-browser cases cover direct links, refresh/fresh tabs, Back/Forward,
independent retries, recorded content/draft retention, socket reconnect, invalid
messages, missing acknowledgements, signing denial, delayed signing, external
servers, hidden older cards, authentication lock and phone/desktop states under
both color preferences. Fixture APIs reject mutations.

Remaining: authoritative historical replay completion (a healthy stream still
cannot prove an absent selected tool is missing), deeper workflow/plan/activity
disclosures, attachments/original-file selections and older event windows,
Commander deep/error/live-seat cases and native/physical-device boundaries.
Main integration and the pending-host list are recorded in today's Deck report;
this slice does not complete the routine's broader acceptance criteria.


## 2026-11-23 — Completed standalone run journals

A selected standalone run's tool list, tool details and input/output inspector
now combine streamed content with authenticated `GetRunJournal` reads for that
run and its descendants. The server contract returns all durable entries for
one run, in sequence order. Reads begin only after the run graph resolves and
every owned run is terminal. Live trees retain their stream and cannot be
declared empty or missing from a partial recording. No new route keys are used.

Successful complete reads restore tools outside the WebSocket's retained window.
An empty completed tool list says that no tools were recorded; an absent selected
tool retains its URL and shows an honest not-found result and title. Denied,
unavailable and malformed reads retain received content and offer a read-only
Retry. Responses validate run ownership, ordered unique sequences and entry
shape before rendering. Queries bind the signing node, account, server, run and
terminal revision, and cached immutable journals survive disclosure/history edits.
Late prior-run/node reads cannot rename or reopen a different selection or a
locked view. Stream retry and durable-read retry remain independent; their
notices follow the selected inspector into its dialog when recovery opens it.

Repeat: `bun run typecheck`, `bun run build`, then
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed completed journal|Seed standalone run tools|Seed run journal' --timeout 30000`.
The real-browser matrix covers direct links, reload, fresh tabs, Back/Forward,
missing/empty/denied/unavailable/malformed results, independent retry, retained
stream content, terminal transitions, delayed reads, external servers, signing
nodes and authentication lock. Fixtures reject mutations and execute no runs.
Phone/desktop screenshots exercise old tools, missing selections, empty lists
and errors under both color preferences.

This closes authoritative restoration for completed standalone tool selections.
Inline run-card completion, older activity/event windows, deeper workflow/plan
disclosures, attachments/original files, Commander/live seats and native cases
remain. See today's Deck report for exact fleet artifacts, rollback paths,
main-integration constraints and any pending hosts.

## 2026-11-24 — Historical run cards and activity entries

In Seed and Sessions, opening a run card’s tool list, details, or input/output
inspector reads the journals of that card and its descendants. The existing
`inline-calls`, `inline-detail` and `inline-tool` links also recover calls that
precede the retained stream. A card opened from an older conversation uses the
same reads. A collapsed list by itself needs no journal snapshot.

Standalone runs and inline cards both take an authenticated snapshot of live
journals and keep their existing subscription. A future tool can still arrive.
A terminal revision gets a fresh snapshot, and only successful reads for the
entire terminal tree establish that a selection is missing. A failed descendant
can be retried independently inside the open inspector. A retry retains the
current URL, stream, draft and successful journal reads.

Standalone Activity uses the same journal. It displays the latest 100 entries
plus any older entries selected by `entry` in the URL. Following a link reveals
the selected row inside the activity pane. Closing its disclosure removes that
older row from the recent window. An empty completed journal and an absent
selected entry have distinct messages. Access failures retain received entries.

Repeat the browser checks with `bun run build` followed by
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed durable|Seed completed journal|Seed inline journal|Seed run disclosure|Seed activity entry' --timeout 30000`.
The tests use read-only fixture data and synthetic signatures. Further owners
include independent workflow/plan disclosures, attachments and original files,
older conversation events, Commander nested/error routes and live remote seats,
and native/physical-device boundaries. Deployment and rollback records are in
the November 24 Deck report.

### Earlier transcript messages

An explicit message or Context link in Seed and Sessions can restore a message
outside the returned transcript. The normal unbounded `GetSession` response
already contains the full history. When a server sets `hasMoreBefore`, the
selected view requests pages of up to 100 events using a strictly decreasing
`beforeSeq`. It stops on the selected event, the end of the transcript, a read
error, or navigation away. Page reads validate the displayed session, its
account and agent, sequence order, and event identities before rendering.

Reload, fresh opens and history traversal restore the same message. Closing
the selection returns to the recent window and preserves the existing composer
and subscriptions. Loading, retry and missing-message states keep the requested
URL. Independent tool and handoff disclosures without a selected event can
still depend on the returned window. Repeat the browser checks with
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed earlier message' --timeout 30000`.

### Original PDFs

**Open original** opens a new Cyberdeck tab at `#/edit` with `original=1`,
the selected file, machine, initial page and zoom. The address contains no
access token. Each browser authenticates its own file read. A signed-out local
read returns to the lock screen with the requested URL intact. A denied peer,
missing file, invalid header or unavailable machine has its own title and a
read-only retry. **Return to preview** restores the selected page and zoom.
The opener keeps its rotation and history.

The full Mozilla PDF.js viewer receives authenticated document bytes in memory.
Its frame is created from the bundled viewer template. The same template works
on the private Probe dashboard, which prohibits framing HTTP responses.
The parent owns history and the title. Page, zoom, rotation, sidebar, scroll
and spread mode, Find query, its options and occurrence, and document properties
restore without remounting the reader. A spread in page-at-a-time mode opens at
its leading page. An absent outline, missing occurrence or out-of-range page
retains its own address and offers recovery. A receiving browser enters its
own PDF password. Form values and annotation edits live in the open reader. Its
Save button exports edited bytes. Download original exports the source file.

**Open in browser viewer** hands the authenticated blob to a separate native
reader with the initial page and zoom. Share the Cyberdeck address to reopen
the full reader in another browser. A detached native window owns its later
navigation. URLs never contain form contents, annotation drafts or passwords.
Repeat with `bun test tests/pdf-navigation.test.ts --timeout 90000`.

### Commander training inspectors

An archive link restores its observed board square and opened decision or policy
fields. Live links preserve independent local and remote seats, squares and
decision fields. Idle seats wait at the selected URL. A malformed snapshot
affects only its own side. Experiment links use `batchShow` to select candidate
regression results, settings and source. A match opened over an experiment
preserves its underlying selection on Back. An incomplete evaluation, absent
candidate and malformed experiment have distinct states. Clipper's Commander
source, browser checks and backup are recorded in the November 24 Deck report.

The workshop editor restores `editorShow=schema,api` for a particular tactic
and version. Archived source, schema and parameters are read-only. The latest
editor retains an unsaved draft through disclosure and history changes. A
returned version must belong to the requested tactic. Malformed lists and
wrong-owner results leave the selected URL in place with an error and retry.

Remaining owners include independent transcript tool and handoff selections
that lack a message ID, attachments, deeper workflow plan and activity details,
Commander account/recording and live-game availability, and controls inside
native PDF viewers and physical kiosks. See the run report for the verified
fleet and the pending Starlight installation.

A selected transcript message stays visible when the composer or viewport changes
height after restoration. Scrolling, touching or using the keyboard inside the
transcript releases that positioning. The installed PDF smoke script also checks
**Open original** with an authenticated generated file and a signed-out browser.

### Historical transcript selections and message attachments (November 25)

Seed and Sessions recover transcript tool inspectors, tool detail and thinking
disclosures, and incoming and outgoing handoffs even when their URL has no
message ID. The search follows authenticated transcript pages until it finds
each selected call or event. It includes the beginning of a contiguous tool
group before replacing a tool URL with its canonical message anchor. A result
in the latest page can therefore recover an input from an earlier page. Loading,
access errors, and Retry retain the selection. After the transcript is exhausted,
valid selected handoffs remain visible alongside an absent selection.

A recorded message lists links for its attached files. Both views accept
`panel=attachment&event=<message-id>&attachment=<content-sha256>`. An attachment
opens only if the selected message lists that file for that session. The
recipient's signing account and selected server own the read. Preview and inline
renderers share a query scoped to that owner. The response must identify the
requested file and session and match its byte count. Browsers with Web Crypto
also verify the content digest. A share link contains no attachment bytes or
credentials. The preview shows raster images, plain text or JSON (first 64 KiB),
or metadata for other file types. Image decoding and read failures can retry
in place. Escape returns to the message. Browser Back restores the preview.

Repeat the focused checks with `bun test tests/seed-titles-browser.test.ts
--test-name-pattern 'Seed archived selection|Seed attachment|Seed earlier message'
--timeout 30000` after a frozen install and build. Use
`CYBERDECK_NAV_SHOTS=<directory>` to capture visual cases. Outstanding coverage
includes deeper workflow plan/activity disclosures, older run lists, Commander
account/recording errors and naturally active seats, opaque PDF controls and
physical kiosk/gamepad behavior. The dated Deck run report records host status.

### Recorded workflow steps and large run trees

An expanded workflow tool on a transcript, a recorded run card, or a standalone
run can open its child step error. The URL uses `workflow-error` with a JSON
pair containing the expanded detail token and the failed child run ID. On an
inline card the detail token also identifies its owning run. Back returns to the
same step and transcript. A link to a script-only step opens its Seed run on the
selected node. A completed workflow reads its recorded step tree without
subscribing to a live run.

A service without pagination returns up to 200 steps. When that window fills, the UI identifies
the limit. Cursor-capable services can enumerate the full tree as described below. A linked error, tool or Activity entry can resolve an older child
and its ancestors with signed reads. The account, root, chain and depth must
agree before the selected child's recorded journal is read. General Code,
Activity and tool lists show the steps returned by the service. The legacy service has no continuation cursor.

Run the workflow regression cases with `bun test tests/seed-titles-browser.test.ts
--test-name-pattern 'Seed workflow (steps|window)' --timeout 30000`. They cover
both transcript hosts, standalone and inline journals, script-only steps,
out-of-window owners, denied reads, malformed lineage and late navigation.

### Screen remote and Commander recording comparisons

`#/remote` opens the serving machine's screen in tap/drag mode.
`#/remote?mode=scroll` selects scrolling. A mode change keeps the screen socket,
canvas and unsent input. Connection failures own the title, and **Reconnect**
retries at the same URL. A link that explicitly names a different node leaves
the local screen disconnected. An expired or absent credential opens the token gate at the requested remote URL. Screen input, volume and kiosk navigation remain
explicit user actions. The fixture opens an isolated screen stream and records
outgoing commands during restoration. Run `bun test tests/screen-remote-navigation.test.ts`.

Commander on Clipper accepts `compare=<tactic-id>` in recording, replay and
workshop inspectors. It restores the receiving account's comparison selection
and the requested decision without executing a tactic. The recording player
and inspector now read one transcript. Read failures and mismatched recording
or match IDs retain the link and offer Retry. See Clipper's
`~/Code/Commander/docs/navigation.md` and the November 25 Deck report.

### Files selections, folder tree and recursive search (November 28)

A Files link can carry repeated `selected=<filename>` parameters for the
current directory. Clicking rows, modifier selections, Shift ranges and Clear
write one history entry per change. Duplicate names and path components
canonicalize on entry. Missing or filtered rows stay identified in the link
and show a notice. Only visible entries returned by the selected machine are
eligible for file actions. Opening File info keeps the selection underneath.

Repeated `tree` values identify expanded sidebar branches. For example,
`tree=~/Library/Summer` opens both folders under Home. `tree=/Library`
opens the separate filesystem-root branch. Only the deepest open path of each
branch is needed. `home-tree=closed` records an explicitly collapsed Home.
The desktop sidebar restores as directory listings arrive. Folder navigation
retains its branches, and switching machines starts a fresh tree. An unresolved
branch displays its failure and keeps the URL available for Retry or correction.

Recursive search keeps its URL through loading, failure, retry and successful
results. Opening a result selects it in its containing directory. A current
unauthorized read opens the unlock screen at the requested URL. A superseded
request cannot lock the next view.

### Seed and Sessions run history (November 28)

Open **Run history** in a session's options menu. The `panel=runs` link
opens the receiving account's read-only history. `run-page=2` through
`run-page=4` select later pages of 50. The dialog asks for the most recent
200 root runs on the selected server and signing node. Each row must belong to
that session and its owning account. Page changes reuse the result and keep the
composer and its subscriptions mounted. Each run title links to its standalone
view. Back returns to the same page. A denied read can retry in place. If the
requested page has disappeared, its link offers the last available page.

Run the Files and Seed regressions after `bun run build`.

```sh
bun test tests/navigation-browser.test.ts
bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed run history|Seed workflow (steps|window)'
```

The legacy signed ListRuns response returns at most 200 rows. Named older roots and named
workflow descendants still use the independent recovery paths described above.
The 200-run session history window and the 200-step tree window are separate.

### Files on an unavailable machine

Files waits for the fleet list before reading a named peer. An offline or
unpaired machine keeps its own address, selection, title and machine picker.
Retry checks the list again at the same link. A denied directory, sidebar or
search read on a peer checks the serving daemon’s sign-in before opening the
unlock screen. A recipient who is still signed in can keep using the deck.

### A workflow step’s recorded source

In a Seed run’s **Code** section, each source name links to that step within
the current run. The nested route uses `code=1&source=<run-id>`. **All workflow
source** and Back return to the surrounding list. A focused link restores the
parent run, selected step, signing node, server and document title. Source is
read as recorded text. In a capped tree, a signed read resolves a named step
and its ancestors before showing the source. Missing source, denied reads and
unavailable reads retain the address. Retry repeats the read in place.

After a frozen dependency install and production build, run
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed workflow source'`
and `bun test tests/navigation-browser.test.ts` to check the December 1 changes.

### Desktop connection continuity

A Desktop link names the machine. Opening, refreshing or sharing the link reads
its availability. Connecting requires **Connect**. Once connected, each RDP or
VNC client survives navigation to another machine or view. Back and Forward
return to that client and its unsent text. Leaving releases held input and clears
an unsent VNC password. Hidden clients cannot take focus or change the title.
**Disconnect**, locking the deck and removing a paired machine dispose of the
corresponding connection. Credentials, input and streams stay out of URLs.

Run `bun test tests/desktop-navigation.test.ts tests/desktop.test.ts` after
building. The browser suite uses loopback RDP and VNC fixtures.

### Earlier run activity

In a Seed run, **Earlier activity**, **Newer activity** and **Latest activity**
navigate through the signed journal in windows of 100 entries. A shared
`through=<run-id>:<sequence>` link ends at a particular event. Newer events
leave that endpoint in place. Expanded entries remain visible when they fall
outside the window. Back restores the previous window and its disclosures.
The title identifies the last event in a historical window.

A capped workflow can resolve the named endpoint and verify its ancestors.
A missing or denied journal keeps its URL. The available step set still
comes from the signed run-tree API. To repeat the browser checks, run
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed activity history'`
after a production build.

### Primary filters and Data locations

Home, Controls, Projects, Services and Data canonicalize their own supported
parameters before rendering. Data distinguishes all machines from `node=self`.
Changing machines preserves the repository search and an unqualified location.
A machine-qualified location belongs to that machine and clears on a switch.
An offline or unpaired node, malformed machine list, denied read and missing
location each keep their URL. Retry reads the index. Only the Scan button starts
a scan. Opening a peer link subscribes to that peer’s index through polling.

Run `bun test tests/navigation-browser.test.ts --test-name-pattern 'Data |primary links'`
after a production build.

The desktop activity bar and mobile navigation expose native links. Copying a
destination or opening it in a new tab preserves the current view. Keyboard
focus can move from a Seed or Sessions error popover onto a route link.
Following the link adds one history entry, so Back returns to the open error.
Run the `primary navigation exposes` and `Seed outside navigation` browser
cases to repeat these checks.

### Seed plan steps

A checklist row can link to its details even when it has no child run. The link
uses the stored step ID. In a run the parameter is `step`. In Seed and Sessions
transcripts, `panel=plan&step=…` opens the step over the existing composer.
Recorded cards add `plan-run` to identify the checklist that was visible.
A row with an attached child keeps its existing child action and has a separate
**Step details** link. A nested workflow with its own run opens on the same
signing node and server. Back restores the originating transcript selection.

A run-owned checklist uses a signed read scoped to the session and account.
A newly shared step from an ownerless checklist gets a `plan-ref`. When the
displayed transcript contains the matching `plan` or `update_plan` call, the
reference includes its sequence and a digest of the normalized checklist.
Opening that link reads the recorded input, including its original statuses,
even after another checklist reuses the step ID. The dialog labels it **Recorded
plan update**. A denied or mismatched read keeps the URL and offers Retry.

Without a matching transcript event, the reference identifies the current
checklist by its title and ordered step IDs and labels. Status can advance.
Replacing that checklist gives the link a missing state. Older links that
contain only a step ID still follow the current session plan. Each link also
requires access to its signing node and account.

Repeat after building with
`bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed legacy plan|Seed plan step|Seed workflow steps' --timeout 90000`.


### cmux surface and workspace links

A machine-only link such as `#/cmux?node=peer` waits for that machine. Surfaces
use their UUID when the daemon supplies one, and legacy refs upgrade in place.
The scrollback option belongs to the surface URL. A workspace form adds
`panel=new&target=peer` over the current surface. Back and Forward restore
the target while the form is open. An unavailable target disables Create.
Unsent terminal input belongs to its surface. Workspace name, cwd and command
drafts stay in memory on the selected machine’s form.

### Cloud archive links

Large archives expose 300 rows per page. The `page`, `q`, `conversation`,
`provider` and `node` parameters restore the results and selected document.
The first page and default provider are implicit. Search starts a history
entry and returns to the first page. Fresh archive links read the archive
without starting a browser profile. An existing remote-browser connection
can remain open as the archive changes. Missing pages or nodes, denied reads
and unavailable data retain their address. Retry repeats reads on the selected
machine. The provider sync action remains explicit.

After building, run `bun test tests/navigation-browser.test.ts --test-name-pattern 'Cloud|cmux'`.
For Crate, run `CYBERDECK_TEST_UI=<Cyberdeck>/dist/ui bun test --timeout 90000`
from Clipper’s Crate checkout. The embedded test uses generated silence and the
real parent bundle. The local Crate README documents the stable selection format
and the optional loopback static-asset origin.


### Decisions and registered application links

Each Decisions card heading is a link to `#/decisions?item=<id>`. More and Less
preserve the other expanded cards. The Add form can be opened over a selection
with `panel=add`. Browser history restores the form and selection. Sharing a
link carries neither the answer nor the Add form’s draft. A missing review from
an unavailable PR source can be retried at its original URL.

Opening an application card asks its existing iframe to render the registered
entry path, query and fragment. The parent replaces the card URL with the
child’s canonical acknowledgement. A deep link, the Applications list and
the entry page remain three separate destinations in browser history.

Build first and run the following checks. Set `CYBERDECK_TEST_ASSETS` to a
loopback server for an installed UI bundle to use the same read-only fixtures.

```sh
bun test tests/navigation-browser.test.ts --test-name-pattern Decisions
bun test tests/embedded-navigation.test.ts tests/afterglow-navigation.test.ts --timeout 90000
```

### Music playlist dialogs and disclosure links

In Afterglow’s Music tab, `dialog=add&track=<id>` opens the playlist chooser for a
specific track. `playlist-page=2` opens its second page of destinations.
`dialog=new` opens an empty form. On a playlist shelf, `dialog=rename` opens the
form with the current name after checking the signed-in account’s editing
permission. A fresh tab signs in independently and returns to the same dialog.
Names typed into either form stay in the tab. Only an explicit save or choice
writes to Spotify. Missing content, denied reads and malformed responses have
their own titles and a read-only retry.

`list-page=2` restores the sidebar and overview through their second page of
playlists. Repeated `section=archive` and `section=connection` parameters open
Music archive and Playback & connection. The connection section also opens the
signed-out account setup details. Direct links and history share the mounted
Music player. The track action menu, device commands and draft names are transient.

Repeat with `bun test tests/spotify-e2e.test.ts --timeout 90000`. The suite uses
a fixture account, a simulated player, and generated audio for the recording
test. It supports `CYBERDECK_TEST_ORIGIN` for checking an installed bundle.

## 2026-12-06

### Data, Files and Editor

A Data location can use `page=2` and higher. Direct links, Next, Previous and
browser history retain the machine, root and repository search. Changing the
filter resets the page. Directory rows sort by size, then machine and path.
A valid positive page beyond the available rows retains its own URL, title and
first-page recovery. On Yacht, `#/data?node=self&page=24` opened the final 52
of 2,352 directories on December 6.

In Files, `permissions=<entry name>`, `create=file` and `create=folder` open the
corresponding dialogs in the linked directory on the selected machine. File info,
permissions and creation are mutually exclusive in that order. Permissions requires
a visible entry with a mode in the authorized listing. An unavailable target or a
denied listing retains its link. Opening a form reads its initial values. Changing a
name, checkbox or recursive flag stays within the tab. Apply and Create require a click
or keyboard submission.

For text in Editor, `panel=find` opens CodeMirror Find, `q` carries the search,
and `case=1`, `regex=1` and `word=1` select its matching options. Choosing a
result adds `match`, its zero-based UTF-16 offset in the document. Restoration
checks that the query matches at that offset. A changed file or invalid regular
expression has its own visible state and title. The route preserves the live
editor, undo history and draft. Replacement text stays within the editor.

### Afterglow and Seed

Afterglow’s wrapper consumes a child selection once. Consecutive child actions
keep their order while Back and Forward retain the existing player document.
Incoming routes and parent restoration use the browser’s fragment encoding for
spaces and Unicode. The bridge still checks both origin and source.

Seed and Sessions accept `run-page=5` and higher. The client follows signed
`ListRuns` continuations in groups of up to 200 to reach the requested 50-row
session page. Workflow trees use the same cursor contract. Each batch validates
its rows, owner, direction and continuation. Leaving the view cancels remaining
reads. A service that omits the cursor keeps its explicit 200-row window and
known-ID recovery. Clipper’s live signed response still omitted the cursor on
December 6. The companion service change and end-to-end checks are in the Deck
run report.

Repeat from a built checkout with a local headless Chromium installation.

```sh
bun install --frozen-lockfile
bun run typecheck
bun run build
bun test tests/navigation-browser.test.ts --test-name-pattern 'Files |Editor|^Data '
bun test tests/afterglow-navigation.test.ts tests/pdf-navigation.test.ts
bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed cursor|Seed run history|Seed workflow (steps|window)' --timeout 90000
```

### December 7 additions

- Projects pages the filtered unassigned-repository list at 300 rows per page.
  A partial fleet response distinguishes an unconfirmed page from a known
  missing one. Files links name the reporting node. Session creation remains
  an explicit separate action.
- Seed and Sessions can read earlier signed event pages and expand compacted
  plan events. A matching checklist revision upgrades in place to its digest
  and event sequence. A denied or mismatched response keeps the original URL.
  Source changes cancel older reads.
- Afterglow uses `watch/<infohash>/<file-index>` in both the standalone app and
  its Cyberdeck frame. A legacy numeric ID upgrades against the current library.
  Once upgraded, the link survives rqbit ID reassignment. Playlist and entry
  context survive. The frame keeps one player when normalizing an active link.
  If the child cannot acknowledge a route, the parent retains the selection
  and reports an unavailable view. Open it separately or copy the dashboard link
  into a signed-in Probe browser. A direct click from an unrelated site can lose
  its fragment at the host-only cookie sign-in redirect. Retry reconnects a responding player in place.
- The full PDF viewer and the authenticated browser-viewer handoff are described
  under Original PDFs. The URL uses `sidebar`, `scroll`, `spread`, `properties`,
  `find` and `hit` in original mode. Search options use `caseSensitive`,
  `entireWord`, `highlightAll` and `matchDiacritics`. The match number is
  one-based within the selected page.

Repeat the changed cases from a production build.

```sh
bun test tests/pdf-navigation.test.ts tests/afterglow-navigation.test.ts --timeout 90000
bun test tests/navigation-browser.test.ts --test-name-pattern 'Projects repository|primary links'
bun test tests/seed-titles-browser.test.ts --test-name-pattern 'Seed paged checklist|Seed plan step|Seed cursor' --timeout 90000
AFTERGLOW_PUBLIC="$HOME/Code/BoticalMedia/public" bun scripts/check-afterglow-watch-links.ts
```

Open acceptance includes inaccessible Seed events and the live service's capped
run listings, occupied Commander and cmux seats, physical kiosk inputs and
Starlight’s live installation. Detached native apps manage their own UI.
The December 7 fleet report records the specific verification boundaries.


### December 10 — Disks

Each capacity-map cell links to its volume in the fleet view. The mount label links onward to Storage on the same machine. For example, `#/disks?filesystem=tank&folder=%2Farchive%2Fphotos&mount=%2Farchive&node=peer-a` opens a measured folder and its ancestors. The node is the paired ID. An omitted node on a volume or pool means the machine serving the link.

A pool link uses `pool=<name>`. Expanding its recorded error files adds `panel=errors`. Other open folders and error lists travel in sorted, repeated `open` parameters. Each value is a JSON array containing either the node and pool, or the node, filesystem, mount and deepest open folder. Only recorded results can be expanded. Opening a link never invokes **Measure now** or **Measure again**.

Run `bun run build` and `bun test tests/storage-navigation.test.ts tests/drives.test.ts` to repeat the fixture checks. They cover encoded names, two machines reporting the same mount, concurrent disclosures, history, fresh opens, incomplete links, old daemons, denied reads and stale responses.

### December 10 — Agents

The session index shows 80 results per page. A page link keeps the selected Deck run, log, search text, host, tool and handoff disclosure. Changing a filter resets the page. Session row titles for ChatGPT and Claude archives open the recorded conversation on the machine that supplied the index. Resuming a terminal session still requires pressing Resume. `follow=0` restores a log with automatic scrolling turned off.

The session indexes are read independently and filtered locally. If one source fails, its message and retry control appear beside the available results. A page beyond those results stays unconfirmed until all selected sources have answered. Use `bun test tests/navigation-browser.test.ts --test-name-pattern 'Agents |late session searches'` after building.

### December 10 — Editor and file-backed Markdown

Opening a file reference in a project, its TODO entries, an agent handoff or a result log resolves relative paths beside the source document on its reporting machine. A directory reference ending in a slash opens Files. Existing Cyberdeck fragments and external URLs retain their destinations.

Editor accepts `anchor=<heading-slug>` for Markdown headings and `anchor=L12-L15` for text line ranges. A Markdown link to a repeated heading uses the numeric suffix, such as `track-list-1`. The Markdown parser excludes fenced code. Missing anchors keep their URL, name the failure and leave the document available. Anchor navigation moves the editor selection without changing its buffer.

Audio and video playlist links accept `repeat=1` and `shuffle=1`. These flags carry through an explicit track change. Back and Forward in the same file update the controls on its existing player. The playback position, paused state, native volume and running transcode belong to the player. The acts of seeking and listening do not add history entries.

Run `bun test tests/navigation-browser.test.ts --test-name-pattern 'Markdown references|Editor playlist|Editor retains media'` against a production build. The browser fixtures exercise two machines, duplicate headings, missing headings, line ranges, generated audio, refresh, fresh tabs, history and player identity.

### December 11 additions

Services identifies a particular row with `#/services?host=<host>&svc=<name>&type=<probe-type>`.
Omitting the host or type selects matching rows. Returning to a host heading shows all
its services. Retry reading uses the recorded inventory. Probe now, logs and restart
continue to require explicit actions.

Sessions keeps a previously opened shell attached beneath the New form. Back returns
to the same terminal, including output or an exit received while the form was open.
Opening a form in a fresh tab creates no terminal attachment. An unknown or offline
destination disables Open and appears in the title. Local session links accept
`node=self`. An unselected link can use it to request the local machine's newest session.

Applications cards and Casework consoles provide native links. A failed catalog read
can retry at the requested nested address while other visited frames remain alive.
A forbidden catalog read disposes registry-owned frames. A local authentication failure
returns to the lock screen. The Casework instructions have their own address,
`#/applications?panel=connect`. Each visit needs an explicit click to reveal the QR.
Navigating away disposes the QR and cancels an outstanding read.

From a built checkout, repeat the browser checks with:

```sh
bun test tests/navigation-browser.test.ts --test-name-pattern '^(Services |Sessions restores local aliases|Sessions identifies)'
bun test tests/term-navigation.test.ts tests/embedded-navigation.test.ts tests/afterglow-navigation.test.ts tests/casework-navigation.test.ts --timeout 45000
```

A paired Seed link waits for fleet discovery before opening the named machine's
signing bridge. Missing machines, offline peers and unreadable fleet lists have
distinct titles and a read-only retry. An open peer view keeps its content through
an offline report. An explicit unpair releases it. Seed and Sessions distinguish
a denied peer bridge from an expired serving login. Neither falls back to another
signer. Seed accepts `node=self` for the serving machine. Seed, Desk and Files
remove unrelated query parameters before mounting their views.

The root-route browser matrix enumerates every entry in `VIEW_NAMES`. For each
entry it checks the canonical fragment and document title on first open, reload,
a fresh browser context, Back and Forward. Its read-only fixtures cover a
missing Seed bridge, an unselected storage item and the default project, agent
run, shell and cmux surface. Repeat with a production build:

```sh
bun test tests/navigation-browser.test.ts --test-name-pattern '^Primary root restores'
```

Sessions selects the newest creation timestamp across eligible machines. When
timestamps tie, it orders by machine ID (local first), then by session ID.
The same unselected link therefore picks the same shell when peers answer in a
different order.

### Opening private links while signed out (December 14)

The first fleet discovery response can open the token gate even when the
requested private view has no item to read (Storage and Editor). Local
controller settings and unknown-route errors remain accessible. A background
discovery failure after a successful fleet read does not trigger this fallback.
The signed-out matrix checks unlock, final address, title and history length
for all private roots. It exercises local Controls separately.

Storage accepts only the first filesystem, mount and node values, defaulting
to node=self before the view mounts. A peer 401 checks the serving login,
including on the legacy dashboard path. A denied peer offers Retry at the
same URL and clears prior readings. A delayed login failure follows the
current volume on that machine and cannot lock a view that has left it.

```sh
bun run build
bun test tests/navigation-browser.test.ts -t 'Signed-out|Storage keeps|Storage applies|Primary root'
bun test tests/storage-navigation.test.ts
```

### Generic application links (December 16)

Once the catalog identifies a generic frame, its URL keeps the first app,
non-local node and nested route. The node carries the Applications list context.
The app still opens at its registered origin. The Applications link preserves
that node, including when opened in another tab. A child acknowledgement
replaces the default route without adding history.

The parent checks the encoded length and root-relative path after URL
normalization. Invalid links and unanswered deep links hide the previous
document while keeping it mounted. Back can restore the same session.
Afterglow, Casework and built-in applications retain their own parameters.

Run `bun run build` and `bun test tests/embedded-navigation.test.ts --timeout 90000`.

### Afterglow tabs and Music pages (December 17)

A Films & series link keeps one app, the optional Applications list node and
the child route. The tab opens Discover. A Music link keeps the first selected
node and Music filters, including the distinct archive and connection sections.
The router drops fields from the other tab before either player reads them.
The local node alias is implicit. Switching tabs keeps the existing players.

While a retained Afterglow frame catches up to a different route, its previous
view stays hidden. A matching response from the registered origin and frame
reveals the same document. An unanswered link still offers Retry and a
standalone link. Cyberdeck remains the sole owner of browser history.

In Music, Load more keeps Radio and the query. Page 21 and later reopen by
following the service's continuations from the first page. Advancing a single
page reuses results from the same account, node and shelf filters. A repeated
continuation or a missing page keeps the requested address and offers retry.
The document title includes the page. A delayed fullscreen exit cannot take
over a new selection.

Repeat from a built checkout. The player check uses an Afterglow public assets
directory, loopback APIs and generated audio.

```sh
bun test tests/afterglow-navigation.test.ts tests/spotify-e2e.test.ts tests/spotify.test.ts --timeout 90000
AFTERGLOW_PUBLIC=/path/to/afterglow/public bun scripts/check-afterglow-watch-links.ts
```

### Afterglow addresses and Seed session pages (December 29)

The Afterglow frame carries the internal route even when the child uses
readable paths. For example, an older link with a 40-digit file ID can
receive a reply with its first ten hex digits. Only the registered frame
at the registered origin can confirm the change. File number, playlist,
entry and other query values must still match after URL encoding. This
confirmation replaces the outer URL and leaves the player mounted. A child
using fragments can still echo the full ID. An invalid playback address
cannot select a different file by accident.

Library links keep one tab, filter and applicable page. The frame supplies
the parent origin and TV setting. A filter edit adds one history entry,
then replaces it as typing continues. Back restores the previous page.
The dashboard title includes the filter and page, or the selected show
season. The embedded app owns result counts and chooses the last available
page if the collection has shrunk.

Seed’s global and server session lists keep the page count in the URL and
rebuild continuations on the selected signing node. A structured cursor
must match the final row’s update time and ID. A repeated pair is an error
even if decoding produced a new object. Older string cursors still work.
Retry keeps the URL and already loaded rows. This is separate from the
optional continuation on the ListRuns endpoint.

Run these checks with the production bundle and a local copy of Afterglow's
public files. All playback, catalog and account data in the player check
come from loopback fixtures.

```sh
bun install --frozen-lockfile
bun run typecheck
bun run build
bun test tests/afterglow-navigation.test.ts tests/embedded-navigation.test.ts --timeout 90000
bun test tests/seed-titles-browser.test.ts -t '^Seed (session cursors|global session pages|server pages|global list rounds|malformed lists|later global|delayed global)' --timeout 90000
AFTERGLOW_PUBLIC=/path/to/afterglow/public bun scripts/check-afterglow-watch-links.ts
```


### Afterglow credits and detached PDF navigation (December 30)

A person can appear in a dialog over another page, for example
`saved?person=Q42&role=Writer`, or at `person/Q42?role=Writer`. The latter
has no underlying page. The private fragment client opens it over My list.
The parent keeps the selected node, gives each credit filter one history
entry and omits the default All. The path client replaces its own location
when a credit chip is clicked. The private client labels its messages
`routeFormat: "fragment"` and already distinguishes clicks from corrections.
Only the registered origin and window may send either form. A repair for a
role missing from the private catalog replaces the existing entry. The
dialog owns loading, denial, missing person and retry titles. History changes
confined to the dialog leave the underlying Library player in place.

The detached PDF test uses Playwright's full Chromium build. It opens the
built-in viewer from a peer's authenticated three-page fixture, checks the
actual page and zoom controls, changes the detached page, then navigates the
dashboard away and back. The shareable address remains the dashboard URL.
A browser-created blob is local to that browser and has its own lifetime.
This check covers Chromium's PDF viewer only.

Run from a production build with a local copy of each supported Afterglow
client. The people fixture blocks external requests and uses fictional
credits. The default headless shell lacks the browser PDF extension.

```sh
bun test tests/afterglow-navigation.test.ts tests/embedded-navigation.test.ts --timeout 90000
AFTERGLOW_PUBLIC=/path/to/afterglow/public bun scripts/check-afterglow-people.ts
CYBERDECK_PDF_BROWSER_CHANNEL=chromium bun test tests/pdf-navigation.test.ts -t 'PDF detached'
```

### Controller Back and PDF readers (December 31)

Controller Back follows the previous entry in the same dashboard. Replaced
search text is skipped, and browser Forward can still return to the next
machine or app selection. On a fresh application link with no previous
dashboard entry, Back replaces the entry with the Applications list for the
selected node. Another Back returns home. Older web views use a boolean
entry marker when the browser cannot identify the preceding document.

In kiosk mode the dashboard can send a Back press to its focused app.
Transient controls, including the controller keyboard, get first use of
the press. For registered routes, the input bridge checks the parent,
frame origin, focus and current URL before letting the dashboard traverse
history. The frame cannot issue a controller action. A running kiosk uses
the input bundle it compiled at startup until its next normal launch.

The native N64 test runs the real Vault UI against a loopback fixture. A
delayed launch acknowledgment arrives while Files is open. Back and Forward
keep one launch, and a change of game owner dismisses the old UI without
stopping the new game. A separate check on Enuc connected this UI to
the installed game routes and RetroArch on an isolated virtual display.
A generated three-band N64 program kept the same start time, window and
rendered colors through Files, Back, Forward and Back. This check excluded
the physical display, audio and input devices.

Firefox can load the original PDF reader in a portal that denies HTTP
frames. Its local reader explicitly allows packaged assets under the
dashboard origin and resolves annotation images beside the pinned CSS.
Chromium and Firefox tests inspect the detached page and zoom controls.
Playwright WebKit exposes the PDF plug-in and its address to the test.
A separate macOS WKWebView check rendered page 2 and used native Find to
move to page 3. The detached view stayed there through dashboard navigation.
The native viewer displayed identical page sizes for 100%, 125% and 175%
links. Use the Cyberdeck reader when sharing a precise zoom level.
The December 31 Deck report links the device checks and their fixtures.

After building, run the following with the corresponding Playwright
browsers installed. Each test uses loopback fixtures.

```sh
bun test tests/tv-browser.test.ts tests/vault-navigation.test.ts --timeout 90000
bun test tests/{afterglow-navigation,embedded-navigation,navigation-browser}.test.ts -t 'controller Back|kiosk Back' --timeout 90000
for channel in chromium firefox webkit; do
  CYBERDECK_PDF_BROWSER_CHANNEL="$channel" bun test tests/pdf-navigation.test.ts -t 'PDF detached|PDF original (opens a shareable|toolbar shares|works through|preserves its full|shared links)' --timeout 60000
done
```

### Screen remote and kiosk shortcuts (January 2, 2027)

The screen and its remote have independent histories. On `#/remote`, Back
and Forward traverse the kiosk. The phone stays in tap or scroll mode.
Home and Afterglow use the kiosk's loopback dashboard address. The stream
supplies the current location. Only an HTTP loopback dashboard root with
a route and no credentials or query can supply its origin. Until that state
is available, the serving machine supplies the port, with 4777 as the
default. The two shortcuts always construct their own destination.

Repeated taps on the same shortcut leave one history entry. The kiosk
also changes just the fragment for controller Home and Controls. Keyboard
events on the focused Screen remote or Cloud canvas reach the remote
session, including Backspace, Escape and arrow keys. When focus leaves
the canvas the dashboard handles its own keys again.

The browser check uses two isolated Chromium contexts on separate
loopback origins. It sends commands through the kiosk's CDP stream handler
to the fixture dashboard, verifies the Afterglow frame survives and checks
that Escape closes a temporary dialog. No physical screen, controller or
media service is involved. Run from a built checkout.

```sh
bun test tests/{screen-remote-navigation,kiosk,tv-browser}.test.ts --timeout 90000
bun test tests/{afterglow-navigation,navigation-browser}.test.ts -t 'Screen remote shortcuts|Cloud browser keyboard|controller Back' --timeout 90000
```
