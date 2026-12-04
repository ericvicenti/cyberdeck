// Ion on the home dashboard: is Ion (the Seed agent that develops Seed) healthy, what needs Eric,
// and are the two cc routines on Clipper that watch and help it (overseer, worker) alive.
// Data: GET /api/ion (src/daemon/api/ion.ts), asked of the machine the Deck is read from.
import { useEffect, useState } from "react";
import { fmtAgo } from "../lib/api";
import { apiOn } from "../lib/sessions";
import { Widget, StackBar, HUD, SEV_COLOR, type Severity } from "./Widgets";
import type { IonHealth, RoutineLast, Tone } from "../../src/daemon/api/ion";

const SEV: Record<Tone, Severity> = { green: "ok", amber: "warn", red: "bad", unknown: "off" };
const LABEL: Record<Tone, string> = { green: "healthy", amber: "needs a look", red: "needs action", unknown: "no report" };

function Dot({ tone }: { tone: Tone }) {
  const c = SEV_COLOR[SEV[tone]];
  return <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: c, boxShadow: `0 0 6px ${c}` }} />;
}

function RoutineLine({ label, last, testId }: { label: string; last: RoutineLast | null; testId: string }) {
  const tone: Tone = !last ? "unknown" : last.status === "ok" ? "green" : last.status === "failed" ? "red" : "amber";
  return (
    <div className="flex items-center gap-2 text-[11px]" data-testid={testId} title={last?.summary || undefined}>
      <Dot tone={tone} />
      <span className="text-zinc-300">{label}</span>
      <span className="ml-auto font-mono text-zinc-500">{last ? `${last.status} · ${last.at ? fmtAgo(last.at) : "?"}${last.host ? ` · ${last.host}` : ""}` : "never ran"}</span>
    </div>
  );
}

export function IonWidget({ node }: { node: string }) {
  const [h, setH] = useState<IonHealth | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => apiOn<IonHealth>(node, "/api/ion").then((x) => { if (live) { setH(x); setErr(null); } }).catch((e) => live && setErr(String(e instanceof Error ? e.message : e)));
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [node]);

  const open = (url: string) => window.open(url, "_blank", "noopener");
  const c = h?.work?.counts ?? {};
  const cc = h?.work?.cc ?? {};
  const snap = h?.overseer.snapshot;
  const needs = snap?.needsEric ?? [];
  const meta = h ? <span className="flex items-center gap-1.5"><Dot tone={h.tone} />{LABEL[h.tone]}{snap ? ` · checked ${fmtAgo(Date.parse(snap.generatedAt))}` : ""}</span> : err ? "unavailable" : "…";

  return (
    <Widget title="Ion" testId="widget-ion" className="md:col-span-2 xl:col-span-3" tone={h?.tone === "red" ? "red" : undefined} onClick={h ? () => open(h.links.oversight) : undefined} meta={meta}>
      {err && !h && <div className="text-[11px] text-zinc-500">{err}</div>}
      {h && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-2">
            <p className="text-xs text-zinc-200" data-testid="ion-headline">{h.headline}</p>
            {h.reasons.length > 0 && h.reasons[0] !== h.headline && (
              <ul className="space-y-0.5 text-[11px] text-amber-300/90">{h.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            )}
            {snap && snap.areas.length > 0 && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1">
                {snap.areas.map((a) => (
                  <span key={a.name} className="flex items-center gap-1.5 text-[10px] text-zinc-400" title={a.note}><Dot tone={a.status} />{a.name}</span>
                ))}
              </div>
            )}
            <div className="space-y-1 pt-2">
              <RoutineLine label="Overseer (cc, hourly)" last={h.overseer.last} testId="ion-overseer" />
              <RoutineLine label="cc worker (every 2 h)" last={h.worker.last} testId="ion-worker" />
            </div>
          </div>

          <div className="min-w-0">
            <div className="hud-label mb-2 text-[10px] text-zinc-500">Work table{h.work?.error ? " · unreadable" : ""}</div>
            <StackBar parts={[
              { label: "running", value: c.running ?? 0, color: HUD.cyan },
              { label: "queued", value: c.queued ?? 0, color: HUD.magenta },
              { label: "waiting", value: c.waiting ?? 0, color: HUD.dim },
              { label: "blocked", value: c.blocked ?? 0, color: HUD.red },
            ]} />
            <div className="mt-2 text-[10px] text-zinc-500">
              cc has {(cc.running ?? 0) + (cc.queued ?? 0)} active · {c.done ?? 0} done in total
            </div>
            {(h.work?.attention.length ?? 0) > 0 && (
              <ul className="mt-2 space-y-1 text-[11px]">
                {h.work!.attention.slice(0, 4).map((i) => (
                  <li key={i.slug} className="truncate">
                    <a className="text-zinc-300 hover:underline" href={i.url} target="_blank" rel="noopener">{i.name}</a>
                    <span className="ml-1.5 text-zinc-500">{i.state}{i.worker === "cc" ? " · cc" : ""}{i.failures ? ` · ${i.failures} failures` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="min-w-0">
            <div className="hud-label mb-2 text-[10px] text-zinc-500">Needs you · {needs.length}</div>
            {needs.length === 0 ? (
              <div className="text-[11px] text-zinc-500">{snap ? "Nothing." : "No overseer report yet."}</div>
            ) : (
              <ul className="space-y-1 text-[11px]" data-testid="ion-needs">
                {needs.slice(0, 6).map((n) => (
                  <li key={n.title + n.what} className="truncate" title={n.what}>
                    {n.url ? <a className="text-zinc-200 hover:underline" href={n.url} target="_blank" rel="noopener">{n.title}</a> : <span className="text-zinc-200">{n.title}</span>}
                    <span className="ml-1.5 text-zinc-500">{n.what}</span>
                  </li>
                ))}
                {needs.length > 6 && <li className="text-zinc-500">and {needs.length - 6} more on the oversight page</li>}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap gap-3 text-[10px]">
              <a className="text-cyan-300 hover:underline" href={h.links.oversight} target="_blank" rel="noopener">Oversight</a>
              <a className="text-cyan-300 hover:underline" href={h.links.review} target="_blank" rel="noopener">Today's review</a>
              <a className="text-cyan-300 hover:underline" href={h.links.work} target="_blank" rel="noopener">Work table</a>
              <a className="text-cyan-300 hover:underline" href={h.links.scheduler} target="_blank" rel="noopener">Scheduler</a>
              <a className="text-cyan-300 hover:underline" href={h.links.guide} target="_blank" rel="noopener">Your controls</a>
            </div>
          </div>
        </div>
      )}
    </Widget>
  );
}
