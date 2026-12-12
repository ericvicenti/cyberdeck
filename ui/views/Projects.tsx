import { routeHash, serviceHash, updateParams, useRouteTitle } from "../lib/navigation";
import { useEffect, useMemo, useState } from "react";
import { apiOn, navigate, fmtAgo } from "../lib/api";
import { type Project, type Session, type ServiceRow, pill, isoAgo, servicesForProject, serviceLogCmd, linkCommand, fleetPath, homePath } from "../lib/control";
import { openTerminal, launchCmd, resumeCmd } from "../lib/terms";
import { useHostTargets, openOnHost } from "../lib/hosts";
import { useFleetQuery, useOverview } from "../lib/fleet";
import { unionByNode, checkoutsFor, unclaimed, groupByNode, nodeHealth, type Tagged } from "../../src/shared/fleetview";
import { NodeStrip, NodeTag } from "../components/NodePicker";
import { Markdown } from "./Markdown";

const UNASSIGNED = "_repos";
const REPOS_PER_PAGE = 300;

type RepoRow = { id: number; path: string; name: string; head_branch: string | null; dirty_files: number; untracked_files: number; stashes: number; ahead: number; risk: string; last_commit_at: number | null };
type Repo = Tagged<RepoRow>;

function validRepos(rows: RepoRow[]) {
  return Array.isArray(rows) && rows.every(row => row && typeof row.path === "string" &&
    typeof row.risk === "string" && (row.head_branch == null || typeof row.head_branch === "string") &&
    (row.last_commit_at == null || Number.isFinite(row.last_commit_at)));
}

/** Projects are fleet-wide: ONE list from the Deck checkout (the slug is the identity), with the
 *  checkouts of every machine merged underneath each project by `${node}:${path}`. */
export function Projects({ params, onLocked }: { params: URLSearchParams; onLocked: () => void }) {
  const { overview: ov, source, error: err, refresh: refreshOverview } = useOverview(onLocked);
  const repoQuery = useFleetQuery<RepoRow[]>("/api/repos", {
    intervalMs: 30_000, onLocked,
    validate: validRepos,
  });
  const [sessions, setSessions] = useState<Session[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  // "here" is the machine serving this page, which is not the Deck source when the overview came from a peer
  const { me, selfName, hosts, nodes } = useHostTargets(ov, source);
  const repoQ = params.get("q") ?? "";
  const setRepoQ = (q: string) => updateParams({ q, page: null }, "edit");
  const selected = params.get("p") ?? "";

  // The cross-host session index is Deck's too: read it from the node that gave us the overview.
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    setSessions([]);
    apiOn<Session[]>(source.node, "/api/control/sessions", { signal: controller.signal }).then(rows => {
      if (!controller.signal.aborted) setSessions(rows);
    }).catch(() => {});
    return () => controller.abort();
  }, [ov?.fleetDir, source?.node]);

  const repos: Repo[] = useMemo(() => unionByNode(repoQuery.results, (r) => r.path), [repoQuery.results]);
  const health = useMemo(() => nodeHealth(repoQuery.results), [repoQuery.results]);
  const projects = ov?.projects ?? [];
  const showUnassigned = selected === UNASSIGNED;
  const current: Project | undefined = showUnassigned ? undefined : (selected ? projects.find((p) => p.slug === selected) : projects[0]);
  useEffect(() => { if (!selected && current) updateParams({ p: current.slug }, "replace"); }, [selected, current?.slug]);
  const parent = useMemo(() => (current?.parent ? projects.find((p) => p.slug === current.parent) : undefined), [projects, current]);
  // Every indexed checkout on any machine that no project claims: the long tail Eric still thinks of as projects.
  const unassigned = useMemo(() => unclaimed(projects, repos), [repos, projects]);
  const unassignedShown = useMemo(() => { const q = repoQ.trim().toLowerCase(); return q ? unassigned.filter((r) => r.path.toLowerCase().includes(q) || r.nodeName.toLowerCase().includes(q)) : unassigned; }, [unassigned, repoQ]);
  const page = Number(params.get("page") || 1);
  const pages = Math.max(1, Math.ceil(unassignedShown.length / REPOS_PER_PAGE));
  const offset = (page - 1) * REPOS_PER_PAGE;
  const rows = unassignedShown.slice(offset, offset + REPOS_PER_PAGE);
  const partial = health.some(machine => machine.state === "error" || machine.state === "offline" || machine.state === "stale");
  const missingPage = !repoQuery.loading && page > pages;
  const pageHref = (next: number) => routeHash("projects", { p: UNASSIGNED, ...(repoQ && {q: repoQ}), ...(next > 1 && {page: String(next)}) });
  const listTitle = [missingPage ? partial ? "Page unavailable" : "Page not found" : page > 1 ? `Page ${page}` : "",
    repoQ, "Unassigned repos", "Projects"].filter(Boolean).join(" · ");
  useRouteTitle(!ov && err ? "Projects unavailable" : showUnassigned ? listTitle :
    ov && selected && !current ? "Project not found" : current ? `${current.name} · Projects` : undefined);
  const children = useMemo(() => (current ? projects.filter((p) => p.parent === current.slug) : []), [projects, current]);
  const projRepos = useMemo(() => (current ? groupByNode(checkoutsFor(current, repos)) : []), [repos, current]);
  const projRepoCount = projRepos.reduce((n, g) => n + g.rows.length, 0);
  const needles = useMemo(() => (current ? [current.name, ...current.repos.map((r) => r.replace(/[/*].*$/, ""))].filter((n) => n.length > 2).map((n) => n.toLowerCase()) : []), [current]);
  const handoffHits = useMemo(() => (ov?.todo.sections ?? []).flatMap((s) => s.entries).filter((e) => needles.some((n) => e.text.toLowerCase().includes(n))), [ov, needles]);
  const projSessions = useMemo(() => (current ? sessions.filter((s) => s.project === current.slug || (current.slug && s.project?.startsWith(current.slug + "/"))) : []), [sessions, current]);
  const projTasks = useMemo(() => (current ? (ov?.collab.tasks ?? []).filter((t) => t.project === current.slug || t.project?.startsWith(current.slug + "/")) : []), [ov, current]);
  const projServices = useMemo(() => (current ? servicesForProject(current, projects, ov?.services?.rows ?? []) : []), [ov, projects, current]);
  const declaredServices = useMemo(() => (current ? projects.filter((x) => x.slug === current.slug || x.slug.startsWith(current.slug + "/")).flatMap((x) => x.services ?? []) : []), [projects, current]);
  const projRuns = useMemo(() => (ov?.collab.runs ?? []).filter((r) => projTasks.some((t) => t.id === r.task)), [ov, projTasks]);

  const hostStatus = (name: string) => hosts.find((h) => h.name.toLowerCase() === name.toLowerCase());
  const onHost = (host: string, cmd: string | undefined, title: string, cwd?: string) => {
    const e = openOnHost({ host, me, hosts, nodes, cmd, cwd, title });
    if (e) setMsg(e);
  };
  // Deck files are edited where the Deck checkout is (the node the overview came from).
  const edit = (path: string) => navigate("edit", { path, node: source?.node });

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="neon text-lg font-semibold uppercase tracking-[0.15em]">Projects</h1>
            <p className="text-xs text-zinc-500">
              {ov ? (
                <>
                  {projects.length} projects · <button className="hover:text-zinc-300 hover:underline" onClick={() => ov.fleetDir && edit(`${ov.fleetDir}/handoff/TODO.md`)}>{ov.status?.handoffOpen ?? "?"} open handoff entries</button> · fleet repo {ov.status?.repo.branch ?? ""}{ov.status?.repo.dirty ? ` (${ov.status.repo.dirty} dirty)` : ""}{source?.node ? <span data-testid="overview-source"> · Deck read from {source.nodeName}</span> : null}
                </>
              ) : err ?? "loading…"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {msg && <span className="text-[11px] text-amber-400/90" data-testid="projects-msg">{msg}</span>}
            <NodeStrip health={health} testId="projects-nodes" />
          </div>
        </header>
        {ov && selected && !showUnassigned && !current && <p role="alert" className="p-4">Project not found: {selected}</p>}
        {err && !ov && <div role="alert" className="mt-6 hud-card p-6 text-sm text-zinc-400">{err} <button className="underline" onClick={refreshOverview}>Retry projects</button></div>}
        {ov && (
          <div className="mt-5 grid gap-4 md:grid-cols-[260px_1fr]">
            <nav className="hud-card p-2" data-testid="project-tree">
              {projects.map((p) => (
                <button
                  key={p.slug}
                  onClick={() => navigate("projects", { p: p.slug })}
                  className={`hud-row flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] ${current?.slug === p.slug ? "bg-sky-500/10 text-zinc-100 shadow-[inset_2px_0_0_#22d3ee]" : "text-zinc-300"}`}
                  style={{ paddingLeft: 8 + p.depth * 14 }}
                  data-testid={`project-${p.slug}`}
                >
                  <span className="truncate">{p.name}</span>
                  <span className={`ml-auto shrink-0 rounded px-1.5 py-0.5 text-[9px] uppercase tracking-wider ${pill(p.status)}`}>{p.status}</span>
                </button>
              ))}
              {projects.length === 0 && <div className="p-3 text-[12px] text-zinc-500">No projects yet. Add folders under projects/ in the fleet repo.</div>}
              {ov.fleetDir && <button onClick={() => navigate("files", { path: `${ov.fleetDir}/projects`, node: source?.node })} className="mt-1 w-full px-2 py-1 text-left text-[10px] text-zinc-600 hover:text-sky-400">browse projects/ →</button>}
              <button
                onClick={() => navigate("projects", { p: UNASSIGNED })}
                data-testid="project-unassigned"
                className={`hud-row mt-1 flex w-full items-center gap-2 rounded-sm border-t border-zinc-800/60 px-2 py-1.5 text-left text-[12px] ${showUnassigned ? "bg-sky-500/10 text-zinc-100 shadow-[inset_2px_0_0_#22d3ee]" : "text-zinc-400"}`}
                title="checkouts on any machine that no project claims"
              >
                <span className="truncate">Unassigned repos</span>
                <span className="ml-auto shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-zinc-400">{unassigned.length}</span>
              </button>
            </nav>

            {showUnassigned && (
              <section className="min-w-0 space-y-4">
                <Panel
                  title={`Unassigned repos across ${health.length} machine${health.length === 1 ? "" : "s"} (${unassignedShown.length}${repoQ ? ` of ${unassigned.length}` : ""})`}
                  right={<input value={repoQ} onChange={(e) => setRepoQ(e.target.value)} placeholder="filter (path or machine)" data-testid="unassigned-filter" className="w-44 rounded-sm border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-sky-500/60" />}
                >
                  <p className="pb-2 text-[11px] text-zinc-500">Every git checkout a daemon indexed that no Deck project lists in its <span className="font-mono">repos</span>. Add a project file under <span className="font-mono">Deck/projects/</span> to claim one; or just start a session in it.</p>
                  {(pages > 1 || page > 1) && <nav aria-label="Repository pages" className="flex flex-wrap items-center gap-x-4 text-xs text-zinc-400">
                    {page > 1 && <a className="inline-flex min-h-11 items-center text-sky-400 hover:underline" href={pageHref(missingPage ? 1 : page - 1)}>{missingPage ? "First page" : "Previous page"}</a>}
                    <span>{missingPage || page > pages ? `Page ${page}` : `Page ${page} of ${pages}`}</span>
                    {page < pages && <a className="inline-flex min-h-11 items-center text-sky-400 hover:underline" href={pageHref(page + 1)}>Next page</a>}
                  </nav>}
                  {!rows.length && (missingPage ? <div role="alert" className="py-2 text-xs text-zinc-400">
                    {partial ? "This page is outside the results from the machines that answered." : "This page is outside the repository list."}
                    {" "}<button className="min-h-11 text-sky-400 underline" onClick={repoQuery.refresh}>Retry repositories</button>
                  </div> : <Empty>{repoQuery.loading ? "Reading repositories…" : repoQ ? "No matching repositories on the reporting machines." :
                    partial ? "No unassigned repositories on the reporting machines." : repos.length ? "Everything belongs to a project." : "No repos indexed yet."}</Empty>)}
                  {rows.map((r) => (
                    <Row key={`${r.node}:${r.path}`} data-testid="unassigned-row">
                      <NodeTag name={r.nodeName} self={r.node === ""} />
                      <a className="min-w-0 w-56 truncate font-mono text-[11px] text-zinc-200 hover:text-sky-400 hover:underline" title={r.path}
                        href={routeHash("files", { path: r.path, ...(r.node && { node: r.node }) })}>{r.path.replace(/^.*\/Code\//, "")}</a>
                      <span className="hidden w-32 truncate text-[11px] text-zinc-400 sm:inline">{r.head_branch ?? "detached"}</span>
                      <span className="hidden min-w-0 flex-1 truncate text-[11px] text-zinc-500 md:inline">{r.dirty_files ? `${r.dirty_files} modified · ` : ""}{r.untracked_files ? `${r.untracked_files} untracked · ` : ""}{r.ahead ? `${r.ahead} local-only · ` : ""}{fmtAgo(r.last_commit_at)}</span>
                      <span className={`ml-auto rounded px-1.5 py-0.5 text-[9px] uppercase ${r.risk === "safe" ? "bg-emerald-500/15 text-emerald-400" : r.risk === "attention" ? "bg-amber-500/15 text-amber-400" : "bg-red-500/15 text-red-400"}`}>{r.risk}</span>
                      <button onClick={() => openTerminal({ node: r.node, nodeName: r.nodeName, cwd: r.path, title: `sh ${r.path.split("/").pop()}` })} className="shrink-0 rounded border border-sky-500/30 px-2 py-0.5 text-[10px] text-sky-300 hover:bg-sky-500/10" title={`open a shell session here on ${r.nodeName}`}>Session</button>
                    </Row>
                  ))}
                </Panel>
              </section>
            )}

            {current && (
              <section className="min-w-0 space-y-4">
                <div className="hud-card p-4">
                  {parent && (
                    <button onClick={() => navigate("projects", { p: parent.slug })} className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500 hover:text-sky-400">↑ {parent.name}</button>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="neon-magenta text-base font-semibold uppercase tracking-[0.12em]">{current.name}</h2>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wider ${pill(current.status)}`}>{current.status}</span>
                    {current.hosts.map((h) => {
                      const st = hostStatus(h);
                      return (
                        <a key={h} href={routeHash("services", { host: h })} title={`services on ${h}`} className="flex items-center gap-1 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-zinc-700 hover:text-zinc-100" data-testid={`host-chip-${h}`}>
                          <span className={`led ${st?.online === true ? "led-on" : st?.online === false ? "led-err" : "led-off"}`} />
                          {h}
                        </a>
                      );
                    })}
                    <button onClick={() => edit(fleetPath(ov.fleetDir, current.file))} className="ml-auto font-mono text-[10px] text-zinc-600 hover:text-sky-400" title="edit this project's index.md">{current.slug} ✎</button>
                  </div>
                  <Markdown text={current.body} className="mt-3" source={{ path: fleetPath(ov.fleetDir, current.file), node: source?.node }} />
                  {current.links.length > 0 && (
                    <div className="mt-3 space-y-0.5">
                      {current.links.map((l, i) => {
                        const cmd = linkCommand(l);
                        return (
                          <div key={i} className="truncate text-[11px] text-zinc-400">
                            {/^https?:\/\//.test(l) ? (
                              <a href={l} target="_blank" rel="noreferrer" className="text-sky-400 hover:underline">{l}</a>
                            ) : cmd ? (
                              <button onClick={() => openTerminal({ node: "", cwd: "", cmd, title: cmd.replace(/^\S+\s+/, "") })} className="text-sky-400 hover:underline" title={`open in a terminal on ${selfName || "this machine"}`}>
                                <span className="font-mono">{cmd}</span>{l.slice(cmd.length)}
                              </button>
                            ) : l}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {children.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {children.map((c) => (
                        <button key={c.slug} onClick={() => navigate("projects", { p: c.slug })} className="rounded-lg border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800">
                          {c.name} <span className={`ml-1 rounded px-1 text-[9px] ${pill(c.status)}`}>{c.status}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <Panel title={`Checkouts (${projRepoCount})`} right={<button onClick={() => navigate("data")} className="text-[10px] text-zinc-500 hover:text-sky-400">all repos →</button>}>
                  {projRepoCount === 0 && <Empty>No checkouts matching {current.repos.join(", ") || "(no repos listed)"} on any reachable machine{health.some((h) => h.state === "error" || h.state === "offline") ? " (some machines did not answer)" : repoQuery.loading ? " yet (asking every machine…)" : ""}.</Empty>}
                  {projRepos.map((g) => (
                    <div key={g.node} data-testid={`checkouts-${g.nodeName}`}>
                      <div className="flex items-center gap-2 pt-2 text-[10px] uppercase tracking-wider text-zinc-500"><NodeTag name={g.nodeName} self={g.node === ""} />{g.rows.length} checkout{g.rows.length === 1 ? "" : "s"}</div>
                      {g.rows.map((r) => (
                        <Row key={`${r.node}:${r.path}`} onClick={() => navigate("files", { path: r.path, node: r.node })}>
                          <span className="w-52 truncate font-mono text-[11px] text-zinc-200">{r.path.replace(/^.*\/Code\//, "")}</span>
                          <span className="w-40 truncate text-[11px] text-zinc-400">{r.head_branch ?? "detached"}</span>
                          <span className="hidden text-[11px] text-zinc-500 sm:inline">{r.dirty_files ? `${r.dirty_files} modified · ` : ""}{r.untracked_files ? `${r.untracked_files} untracked · ` : ""}{r.ahead ? `${r.ahead} local-only · ` : ""}{r.stashes ? `${r.stashes} stashes · ` : ""}{fmtAgo(r.last_commit_at)}</span>
                          <span className="ml-auto flex shrink-0 items-center gap-1">
                            <Action onClick={() => openTerminal({ node: r.node, nodeName: r.nodeName, cwd: r.path, title: r.name })} title={`shell here on ${r.nodeName}`}>$</Action>
                            <Action onClick={() => openTerminal({ node: r.node, nodeName: r.nodeName, cwd: r.path, cmd: launchCmd("cc"), title: `cc ${r.name}` })} title={`start Claude Code here on ${r.nodeName}`} tone="orange">cc</Action>
                            <Action onClick={() => openTerminal({ node: r.node, nodeName: r.nodeName, cwd: r.path, cmd: launchCmd("cx"), title: `cx ${r.name}` })} title={`start Codex here on ${r.nodeName}`} tone="sky">cx</Action>
                            <span className={`rounded px-1.5 py-0.5 text-[9px] uppercase ${r.risk === "safe" ? "bg-emerald-500/15 text-emerald-400" : r.risk === "attention" ? "bg-amber-500/15 text-amber-400" : "bg-red-500/15 text-red-400"}`}>{r.risk}</span>
                          </span>
                        </Row>
                      ))}
                    </div>
                  ))}
                </Panel>

                <Panel title={`Services (${projServices.length})`} right={<a href={routeHash("services")} className="text-[10px] text-zinc-500 hover:text-sky-400">all services →</a>}>
                  {projServices.length === 0 && (
                    <Empty>
                      {declaredServices.length === 0 ? (
                        <>No services declared. Add <code className="text-zinc-400">services: [host/name]</code> to <button onClick={() => edit(fleetPath(ov.fleetDir, current.file))} className="text-sky-400 hover:underline">{current.slug}/index.md</button>.</>
                      ) : ov.services ? `Nothing in the last probe matches ${declaredServices.join(", ")}.` : "Not probed yet."}
                    </Empty>
                  )}
                  {projServices.map((r) => (
                    <ServiceLine key={serviceHash(r)} row={r} showHost onLogs={() => { const c = serviceLogCmd(r); if (c) onHost(r.host, c, `${r.service} @ ${r.host}`); }} />
                  ))}
                </Panel>

                <Panel title={`Handoff entries (${handoffHits.length})`} right={ov.fleetDir ? <button onClick={() => edit(`${ov.fleetDir}/handoff/TODO.md`)} className="text-[10px] text-zinc-500 hover:text-sky-400">edit TODO.md →</button> : undefined}>
                  {handoffHits.length === 0 && <Empty>Nothing in the handoff mentions this project.</Empty>}
                  {handoffHits.slice(0, 20).map((e, i) => (
                    <div key={i} onClick={() => ov.fleetDir && edit(`${ov.fleetDir}/handoff/TODO.md`)} className="hud-row cursor-pointer border-b border-zinc-800/60 px-1 py-1.5 last:border-0" title="open TODO.md"><span className="mr-2 font-mono text-[10px] text-zinc-500">{e.date}</span><Markdown text={e.text} className="inline" source={{ path: fleetPath(ov.fleetDir, "handoff/TODO.md"), node: source?.node }} /></div>
                  ))}
                </Panel>

                <Panel title={`Collab tasks (${projTasks.length})`} right={<button onClick={() => navigate("agents", { project: current.slug })} className="text-[10px] text-zinc-500 hover:text-sky-400">add a task →</button>}>
                  {projTasks.length === 0 && <Empty>No tasks. <button onClick={() => navigate("agents", { project: current.slug })} className="text-sky-400 hover:underline">Add one on the Agents page.</button></Empty>}
                  {projTasks.map((t) => {
                    const run = projRuns.find((r) => r.task === t.id);
                    return (
                      <Row key={t.id} onClick={() => navigate("agents", run ? { task: t.id, run: run.id } : { task: t.id })}>
                        <span className={`rounded px-1.5 py-0.5 text-[9px] uppercase ${pill(t.status)}`}>{t.status}</span>
                        <span className="truncate text-[12px] text-zinc-200">{t.title}</span>
                        {run && <span className={`led shrink-0 ${run.status === "running" ? "led-run" : run.status === "done" ? "led-on" : "led-err"}`} title={`run ${run.id}: ${run.status}`} />}
                        <span className="ml-auto text-[10px] text-zinc-500"><HostLink host={t.host} /> · {t.worker}→{t.reviewer}</span>
                      </Row>
                    );
                  })}
                </Panel>

                <Panel title={`Sessions (${projSessions.length})`} right={<button onClick={() => navigate("agents", { q: current.slug })} className="text-[10px] text-zinc-500 hover:text-sky-400">search sessions →</button>}>
                  {projSessions.length === 0 && <Empty>No indexed sessions for this project.</Empty>}
                  {projSessions.slice(0, 15).map((s) => {
                    const n = nodes.find((x) => x.name.toLowerCase() === s.host.toLowerCase());
                    const browsable = s.host.toLowerCase() === me.toLowerCase() ? "" : n?.online ? n.id : null;
                    return (
                      <Row key={`${s.host}-${s.id}`} onClick={() => onHost(s.host, resumeCmd(s.tool, s.id), `${s.tool} ${s.title.slice(0, 18)}`, s.cwd)}>
                        <span className="w-16 text-[11px] text-zinc-400"><HostLink host={s.host} /></span>
                        <span className={`rounded px-1 text-[10px] ${s.tool === "cc" ? "bg-orange-500/15 text-orange-300" : "bg-sky-500/15 text-sky-300"}`}>{s.tool}</span>
                        <span className="w-14 text-[10px] text-zinc-500">{isoAgo(s.updated)}</span>
                        <span className="truncate text-[12px] text-zinc-200" title={s.title}>{s.title}</span>
                        <span className="ml-auto flex shrink-0 items-center gap-2">
                          {browsable != null ? (
                            <button onClick={(e) => { e.stopPropagation(); navigate("files", { path: s.cwd, node: browsable }); }} className="hidden truncate font-mono text-[10px] text-zinc-600 hover:text-sky-400 sm:inline" title={`browse this directory on ${s.host}`}>{homePath(s.cwd)}</button>
                          ) : <span className="hidden truncate font-mono text-[10px] text-zinc-600 sm:inline">{homePath(s.cwd)}</span>}
                          <Action title={`resume in a terminal on ${s.host}`} tone="sky">resume</Action>
                        </span>
                      </Row>
                    );
                  })}
                </Panel>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** One probed service: LED, host, name, state. The row opens it on the Services page; the button tails its logs. */
export function ServiceLine({ row, showHost, onLogs, onRestart, active, projects }: { row: ServiceRow; showHost?: boolean; onLogs?: () => void; onRestart?: () => void; active?: boolean; projects?: { slug: string; name: string }[] }) {
  const logs = serviceLogCmd(row);
  return (
    <Row active={active}>
      <a href={serviceHash(row)} aria-current={active ? "location" : undefined} className="flex min-w-0 flex-1 items-center gap-2 self-stretch hover:underline focus-visible:outline-sky-400 max-sm:min-h-11">
        <span className={`led shrink-0 ${row.ok === true ? "led-on" : row.ok === false ? "led-err" : "led-off"}`} />
        {showHost && <span className="w-16 shrink-0 text-[11px] text-zinc-400">{row.host}</span>}
        <span className="w-64 truncate font-mono text-[11px] text-zinc-200">{row.service}</span>
        <span className="shrink-0 text-[10px] text-zinc-500 sm:w-24">{row.type}</span>
        <span className={`hud-badge ${row.ok === true ? "neon-green" : row.ok === false ? "neon-red" : "text-zinc-500"}`}>{row.ok === true ? "online" : row.ok === false ? "down" : row.state || "unknown"}</span>
      </a>
      {projects?.map((p) => (
        <button key={p.slug} onClick={(e) => { e.stopPropagation(); navigate("projects", { p: p.slug }); }} className="hidden rounded bg-violet-500/10 px-1.5 py-0.5 text-[10px] text-violet-300 hover:bg-violet-500/20 md:inline" title="open project" data-testid={`svc-project-${p.slug}`}>{p.name}</button>
      ))}
      {row.error && <span className="ml-auto hidden truncate text-[10px] text-zinc-500 lg:inline" title={row.error}>{row.error}</span>}
      <span className={`${row.error ? "" : "ml-auto"} flex shrink-0 items-center gap-1`}>
        {onLogs && logs && <Action onClick={onLogs} title="tail the logs in a terminal on its host">logs</Action>}
        {onRestart && <Action onClick={onRestart} title="restart in a terminal on its host" tone="amber">restart</Action>}
      </span>
    </Row>
  );
}

/** A host name that opens the Services page scrolled to that host. */
export const HostLink = ({ host }: { host: string }) => (
  <a href={routeHash("services", { host })} onClick={(e) => e.stopPropagation()} className="hover:text-sky-400 hover:underline" title={`services on ${host}`}>{host}</a>
);

const TONES = { zinc: "border-zinc-700 text-zinc-300 hover:bg-zinc-800", sky: "border-sky-500/30 text-sky-300 hover:bg-sky-500/10", orange: "border-orange-500/30 text-orange-300 hover:bg-orange-500/10", amber: "border-amber-500/30 text-amber-300 hover:bg-amber-500/10" };
/** Small inline action button; stops the row click. */
export const Action = ({ children, onClick, title, tone = "zinc", disabled, ...data }: { children: React.ReactNode; onClick?: () => void; title?: string; tone?: keyof typeof TONES; disabled?: boolean; "data-testid"?: string; "data-route"?: string }) => (
  <button onClick={onClick ? (e) => { e.stopPropagation(); onClick(); } : undefined} title={title} disabled={disabled} {...data} className={`shrink-0 rounded border px-2 py-0.5 text-[10px] disabled:opacity-40 ${TONES[tone]}`}>{children}</button>
);

export function Panel({ title, children, right }: { title: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="hud-card p-4">
      <div className="flex items-center justify-between"><h3 className="hud-label neon">{title}</h3>{right}</div>
      <div className="mt-2">{children}</div>
    </div>
  );
}
export const Row = ({ children, onClick, active, id, "data-testid": testId }: { children: React.ReactNode; onClick?: () => void; active?: boolean; id?: string; "data-testid"?: string }) => (
  <div id={id} data-testid={testId} onClick={onClick} className={`hud-row flex items-center gap-2 border-b border-zinc-800/60 px-1 py-1.5 last:border-0 ${onClick ? "cursor-pointer" : ""} ${active ? "bg-sky-500/10 shadow-[inset_2px_0_0_#22d3ee]" : ""}`}>{children}</div>
);
export const Empty = ({ children }: { children: React.ReactNode }) => <div className="py-2 text-[11px] text-zinc-500">{children}</div>;
