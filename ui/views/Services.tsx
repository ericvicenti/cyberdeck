import { routeHash, serviceHash, updateParams, useRouteTitle } from "../lib/navigation";
import { useEffect, useMemo, useState } from "react";
import { postOn, wsUrl, navigate, fmtAgo } from "../lib/api";
import { isoAgo, projectsForService, projectsOnHost, serviceLogCmd, serviceRestartCmd, pill } from "../lib/control";
import { useHostTargets, openOnHost, resolveHost } from "../lib/hosts";
import { useOverview } from "../lib/fleet";
import { Panel, Empty, ServiceLine, Action } from "./Projects";
import { confirmAction } from "../lib/tv/confirm";

/** Every host in the Deck manifest with its last probe. The probe is Deck data (the same on every
 *  machine); it is read from this node or, when this node has no Deck checkout, from a peer. A
 *  shell or a log tail for a host runs ON that host: natively here, on its paired node, or over ssh. */
export function Services({ params, onLocked }: { params: URLSearchParams; onLocked: () => void }) {
  const { overview: ov, source, error: err, refresh } = useOverview(onLocked, 60_000);
  const probe = ov?.services;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const { me, hosts, nodes } = useHostTargets(ov, source);
  const focusHost = params.get("host") ?? "";
  const focusSvc = params.get("svc") ?? "";

  const focusType = params.get("type") ?? "";
  // this node pushes probe results over its event bus; a peer's Deck is covered by the poll
  useEffect(() => {
    if (!source || source.node !== "") return;
    const ws = new WebSocket(wsUrl("/api/events"));
    ws.onmessage = (m) => { try { if (JSON.parse(m.data).kind === "services") refresh(); } catch {} };
    return () => ws.close();
  }, [source?.node]);
  // scroll the focused host into view once data is there
  useEffect(() => {
    if (!ov || !focusHost) return;
    document.getElementById(`host-${focusHost.toLowerCase()}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [ov?.fleetDir, focusHost]);

  const probeNow = async () => {
    if (!source) return;
    setBusy(true);
    try { await postOn(source.node, "/api/control/services/probe", {}); refresh(); setMsg(null); } catch (e) { setMsg(`probe failed: ${e instanceof Error ? e.message : e}`); } finally { setBusy(false); }
  };

  const host = hosts.find(h => h.name.toLowerCase() === focusHost.toLowerCase());
  const byHost = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof probe>["rows"]>();
    for (const row of probe?.rows ?? []) {
      if (focusSvc && (row.service !== focusSvc || focusType && row.type !== focusType)) continue;
      const key = row.host.toLowerCase();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(row);
    }
    return groups;
  }, [probe, focusSvc, focusType]);
  const onHostRows = host && byHost.get(host.name.toLowerCase());
  const soleType = !focusType && focusSvc && onHostRows?.length === 1 ? onHostRows[0].type : "";
  const hash = routeHash("services", params);
  useEffect(() => {
    if (!err && host && location.hash === hash && (host.name !== focusHost || soleType)) {
      updateParams({ host: host.name, type: focusType || soleType || null }, "replace");
    }
  }, [err, host?.name, focusHost, focusType, soleType, hash]);

  const projects = ov?.projects ?? [];
  const missingHost = !!ov?.status && !!focusHost && !host;
  const visibleHosts = hosts.filter(h => (!focusHost || h === host) &&
    (!focusSvc || byHost.has(h.name.toLowerCase())));
  const unmatched = !!ov && !!focusSvc && !missingHost && !visibleHosts.length;
  const unavailable = !!ov && (!ov.status ||
    unmatched && (!!err || !probe?.probedAt || (host ? host.online === false : hosts.some(h => h.online === false))));
  const missingService = unmatched && !unavailable;
  useRouteTitle((err && !ov) || unavailable ? "Services unavailable" : missingHost ? "Host not found · Services" :
    missingService ? "Service not found · Services" : undefined);
  const down = (probe?.rows ?? []).filter((r) => r.ok === false).length;
  const onHost = (host: string, cmd: string | undefined, title: string) => {
    const e = openOnHost({ host, me, hosts, nodes, cmd, title });
    setMsg(e);
  };

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        <header className="flex items-center justify-between gap-2">
          <div>
            <h1 className="neon text-lg font-semibold uppercase tracking-[0.15em]">Services</h1>
            <p className="text-xs text-zinc-500">
              {probe?.probedAt ? `probed ${isoAgo(probe.probedAt)} · ${probe.rows.length} services · ${down ? `${down} down` : "all up"}` : err ?? "no probe yet"}
              {source?.node ? <span data-testid="overview-source"> · Deck read from {source.nodeName}</span> : null}
              {focusHost && <> · <a href={routeHash("services", {host: focusHost})} className="text-zinc-300 hover:underline">{focusHost}</a></>}
              {focusSvc && <> · <span className="text-zinc-300">{[focusSvc, focusType].filter(Boolean).join(" / ")}</span></>}
              {(focusHost || focusSvc) && <> · <a href={routeHash("services")} className="text-sky-400 hover:underline">All hosts</a></>}
            </p>
          </div>
          {msg && <span className="text-[11px] text-amber-400/90" data-testid="services-msg">{msg}</span>}
          <button onClick={probeNow} disabled={busy || !ov} data-testid="probe-now" className="hud-badge neon px-3 py-1.5 hover:bg-sky-500/10 disabled:opacity-40" title={source?.node ? `probe from ${source.nodeName}` : "probe from this machine"}>{busy ? "Probing…" : "Probe now"}</button>
        </header>
        {(err || unavailable) && <p role="alert" className="mt-4 text-sm text-amber-400">
          {err || (!ov?.status ? "Host inventory unavailable." : !probe?.probedAt ? "No service probe is available yet." :
            "The last probe could not confirm this service on an unreachable host.")}{" "}
          <button onClick={refresh} className="underline">Retry reading</button>
        </p>}
        {missingService && <p role="alert" className="mt-4">Service not found: {focusSvc}{focusType ? ` (${focusType})` : ""}{focusHost ? ` on ${focusHost}` : ""}.</p>}
        <div className="mt-5 space-y-3">
          {visibleHosts.map((h) => {
            const rows = byHost.get(h.name.toLowerCase()) ?? [];
            const owners = projectsOnHost(h.name, projects);
            const where = resolveHost({ host: h.name, me, hosts, nodes });
            return (
              <div key={h.name} id={`host-${h.name.toLowerCase()}`} data-testid={`host-panel-${h.name}`}>
                <Panel
                  title={<a href={routeHash("services", { host: h.name })} className="hover:underline">{h.name}</a>}
                  right={
                    <span className="flex flex-wrap items-center justify-end gap-2 text-[11px] text-zinc-500">
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px]">{h.kind}</span>
                      <span className="hidden sm:inline">{h.roles.join(", ")}</span>
                      {h.cyberdeck && (
                        <button onClick={() => navigate("fleet")} className="hidden text-zinc-400 hover:text-sky-400 md:inline" title="open Fleet">cyberdeck {h.cyberdeck.version} · {h.cyberdeck.repos} repos · {h.cyberdeck.atRisk} at risk{h.cyberdeck.lastScanAt ? ` · scanned ${fmtAgo(h.cyberdeck.lastScanAt)}` : ""}</button>
                      )}
                      {where.kind !== "none" && <Action onClick={() => onHost(h.name, undefined, h.name)} data-testid={`host-shell-${h.name}`} data-route={where.kind} title={where.kind === "ssh" ? `ssh ${where.alias} from ${me || "this machine"}` : where.kind === "node" ? `terminal on ${where.name}` : "terminal here"}>{where.kind === "local" ? "$ shell here" : where.kind === "node" ? `$ shell on ${where.name}` : `$ ssh ${where.alias}`}</Action>}
                      <span className={`hud-badge flex items-center gap-1.5 ${h.online === true ? "neon-green" : h.online === false ? "neon-red" : "text-zinc-500"}`}>
                        <span className={`led ${h.online === true ? "led-on" : h.online === false ? "led-err" : "led-off"}`} />
                        {h.online === true ? "online" : h.online === false ? "unreachable" : "off-tailnet"}
                      </span>
                    </span>
                  }
                >
                  {owners.length > 0 && (
                    <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500">
                      projects:
                      {owners.map((p) => (
                        <button key={p.slug} onClick={() => navigate("projects", { p: p.slug })} className="rounded-lg border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800" data-testid={`host-project-${p.slug}`}>
                          {p.name} <span className={`ml-1 rounded px-1 text-[9px] ${pill(p.status)}`}>{p.status}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {h.note && h.online === false && <div className="mb-1 text-[11px] text-amber-400/80">{h.note}</div>}
                  {rows.length === 0 && <Empty>{h.online === false ? "unreachable" : "no services declared or not probed yet"}</Empty>}
                  {rows.map((r) => (
                    <ServiceLine
                      key={serviceHash(r)}
                      row={r}
                      active={!!focusSvc && !!focusType && h === host}
                      projects={projectsForService(r, projects)}
                      onLogs={() => { const c = serviceLogCmd(r); if (c) onHost(r.host, c, `${r.service} @ ${r.host}`); }}
                      onRestart={serviceRestartCmd(r) ? async () => { if (await confirmAction(`Restart ${r.service} on ${r.host}?`)) onHost(r.host, serviceRestartCmd(r)!, `restart ${r.service}`); } : undefined}
                    />
                  ))}
                </Panel>
              </div>
            );
          })}
          {ov?.status && !focusHost && !focusSvc && hosts.length === 0 && <Empty>No hosts in fleet.json.</Empty>}
          {missingHost && <Empty>No host named {focusHost} in fleet.json. <a href={routeHash("services")} className="text-sky-400 hover:underline">Show all.</a></Empty>}
        </div>
      </div>
    </div>
  );
}
