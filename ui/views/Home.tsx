import { ProbeFleet } from "../components/ProbeFleet";
// Home: the dashboard. Usage limits for Claude Code and Codex, backup and
// redundancy status, storage across the fleet, agent activity, the Deck control
// summary, services, handoff, and the machine cards with pairing at the bottom.
import { NetworkMap } from "../components/NetworkMap";
import { useEffect, useState } from "react";
import { api, post, navigate, fmtBytes, fmtAgo, ApiError } from "../lib/api";
import { storageRoute } from "../lib/storage";
import { useOverview, refreshNodes } from "../lib/fleet";
import { pairingOrigin } from "../lib/pairing";
import { confirmAction } from "../lib/tv/confirm";
import { ServerIcon, FolderIcon, TerminalIcon, GitIcon, GridIcon } from "../lib/icons";
import type { Dashboard, UsageSummary, DeployState } from "../../src/daemon/api/dashboard";

/** "in ~2 d" from a disk's fill rate (the daemon's hourly samples); nothing when it is not filling or lasts months. */
const fillsIn = (days: number | null | undefined) =>
  days == null || days >= 90 ? null : days < 1 ? "within a day" : days < 14 ? `in ~${Math.round(days)} d` : `in ~${Math.round(days / 7)} wk`;
import type { CodexResets } from "../../src/daemon/codexrpc";
import { apiOn, startSession } from "../lib/sessions";
import { Widget, Meter, StackBar, DayBars, HUD, severity, fmtIn, fmtDuration, fmtInt } from "../components/Widgets";
import { VolumeControl, useAudio } from "../components/VolumeControl";
import { IonWidget } from "../components/IonWidget";

type NodeStatus = {
  nodeName: string;
  version: string;
  commit?: string;
  updating?: boolean;
  repos: number | null;
  atRisk: number | null;
  attention: number | null;
  junkBytes: number | null;
  lastScanAt: number | null;
};
type FleetNode = { id: string; name: string; url: string; added_at: number; last_seen: number | null; online: boolean; status: NodeStatus | null; probe_device?: string | null; transport?: "probe" | "direct"; error?: string };
type FleetInfo = { self: { nodeId: string; name: string; urls: string[] }; nodes: FleetNode[] };
type PairingCode = { code: string; expiresAt: number; urls: string[] };

// ------------------------------------------------------------ usage widget ----

const fmtDay = (ms: number | string | null) => (ms == null ? "" : new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" }));
const fmtWhen = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

/** Usage limits are per account, not per machine: `node` is whichever fleet machine answered
 *  (this one when it is signed in), and it is also where a refresh or a reset runs. */
function UsageWidget({ title, usage, testId, node, nodeName, isSelf, onRefresh }: { title: string; usage: UsageSummary | undefined; testId: string; node: string; nodeName: string; isSelf: boolean; onRefresh: () => Promise<void> }) {
  const u = usage;
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  // Codex reset: null = idle, "loading" = fetching the credits, else the confirmation
  const [confirm, setConfirm] = useState<null | "loading" | CodexResets>(null);
  const [spending, setSpending] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try { await onRefresh(); setNote(null); }
    catch (e) { setNote({ kind: "err", text: `Couldn't refresh: ${e instanceof Error ? e.message : e}` }); }
    finally { setRefreshing(false); }
  };
  const askCodexReset = async () => {
    setNote(null);
    setConfirm("loading");
    try { setConfirm(await apiOn<CodexResets>(node, "/api/usage/codex/resets")); }
    catch (e) { setConfirm(null); setNote({ kind: "err", text: `Couldn't read your resets: ${e instanceof Error ? e.message : e}` }); }
  };
  const spendCodexReset = async (creditId: string | undefined) => {
    setSpending(true);
    try {
      // one key per click: a retried request cannot spend a second credit
      const r = await apiOn<{ outcome: string; message: string }>(node, "/api/usage/codex/reset", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ creditId, idempotencyKey: crypto.randomUUID() }) });
      setNote({ kind: r.outcome === "reset" ? "ok" : "err", text: r.message });
      setConfirm(null);
      await onRefresh().catch(() => {});
    } catch (e) {
      setNote({ kind: "err", text: `Reset failed, nothing confirmed: ${e instanceof Error ? e.message : e}` });
    } finally {
      setSpending(false);
    }
  };
  const openClaudeReset = async (command: string) => {
    setNote(null);
    try { await startSession({ node, nodeName, cmd: `claude '${command}'`, tool: "cc", title: "limit reset", prompt: command }); }
    catch (e) { setNote({ kind: "err", text: `Couldn't open Claude Code on ${nodeName}: ${e instanceof Error ? e.message : e}` }); }
  };

  const meta = u?.fetchedAt ? `${u.source === "sessions" ? "from transcript · " : ""}${fmtAgo(u.fetchedAt)}${isSelf ? "" : ` · via ${nodeName}`}` : u?.error ? "unavailable" : "loading";
  const rs = u?.resets ?? null;
  const next = confirm && confirm !== "loading" ? confirm.credits[0] : undefined;
  return (
    <Widget title={title} testId={testId} meta={<span className="flex items-center gap-2">{u?.plan && <span className="hud-badge text-zinc-400">{u.plan.replace(/^default_claude_/, "").replace(/_/g, " ")}</span>}{meta}</span>}>
      {u && u.available ? (
        <div>
          {u.limits.map((l) => (
            <div key={l.id} title={l.resetsAt ? `resets ${new Date(l.resetsAt).toLocaleString()}` : undefined}>
              <Meter label={l.label} percent={l.percent} active={l.active} right={<span>{l.percent}% used{l.resetsAt ? <span className="text-zinc-600"> · {fmtIn(l.resetsAt)}</span> : null}</span>} />
              {l.resetsAt && <div className="-mt-0.5 text-right text-[10px] text-zinc-600">resets {fmtWhen(l.resetsAt)}</div>}
            </div>
          ))}
          {u.credits && (u.credits.unlimited || u.credits.balance != null) && (
            <div className="mt-2 flex justify-between text-[10px] text-zinc-500">
              <span>credits</span>
              <span className="font-mono tabular-nums text-zinc-300">{u.credits.unlimited ? "unlimited" : fmtInt(u.credits.balance ?? 0)}</span>
            </div>
          )}
          {u.error && <div className="mt-2 text-[10px] text-amber-400">{u.error}</div>}
        </div>
      ) : (
        <div>
          <Meter label="session" percent={null} />
          <Meter label="weekly" percent={null} />
          <div className="mt-2 text-[10px] text-zinc-500">{u?.error ?? "…"}</div>
        </div>
      )}

      <div className="mt-3 border-t border-zinc-800 pt-3" data-testid={`${testId}-resets`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 basis-full text-[11px] text-zinc-300">
            {rs?.via === "api" && (
              <span>
                {rs.available} reset{rs.available === 1 ? "" : "s"} available
                <span className="text-zinc-500"> · {rs.applicable === 0 ? "no limit reached, nothing to reset yet" : rs.applicable == null ? "refills every Codex limit" : `${rs.applicable} usable now`}</span>
              </span>
            )}
            {rs?.via === "cli" && <span>{rs.kind === "session" ? "Session limit reset" : "Limit reset"}<span className="text-zinc-500"> · {rs.kind === "session" ? "once a week, weekly limit still applies" : "refills your limits"} · confirmed in Claude Code</span></span>}
            {!rs && <span className="text-zinc-500">{u?.tool === "codex" && u.source !== "api" ? "resets unknown (usage API unavailable)" : "no reset available"}</span>}
          </div>
          <div className="flex shrink-0 gap-1.5">
            {rs?.via === "api" && confirm === null && (
              <button type="button" data-testid={`${testId}-use-reset`} disabled={rs.applicable === 0} title={rs.applicable === 0 ? "Usable once a Codex limit is reached" : "Spend one reset credit"} onClick={askCodexReset} className="hud-chip neon-green disabled:opacity-40">Use a reset</button>
            )}
            {rs?.via === "cli" && <button type="button" data-testid={`${testId}-use-reset`} onClick={() => openClaudeReset(rs.command)} className="hud-chip neon-green" title={`Opens Claude Code on ${nodeName} running ${rs.command}`}>Use my reset</button>}
            <button type="button" className="hud-chip disabled:opacity-50" onClick={refresh} disabled={refreshing}>{refreshing ? "…" : "Refresh"}</button>
          </div>
        </div>
        {confirm === "loading" && <div className="mt-2 text-[10px] text-zinc-500">reading your resets…</div>}
        {confirm && confirm !== "loading" && (
          <div className="mt-2 rounded-sm bg-zinc-950/70 p-2 text-[11px]" data-testid={`${testId}-confirm`}>
            {next ? (
              <>
                <div className="text-zinc-200">Use your reset? <span className="text-zinc-500">This refills your Codex limits now and cannot be undone.</span></div>
                <ul className="mt-1.5 space-y-0.5 text-[10px] text-zinc-400">
                  {confirm.credits.map((c, i) => (
                    <li key={c.id} className="flex justify-between gap-2">
                      <span>{i === 0 ? "▸ " : "  "}{c.title}{i === 0 ? " (this one)" : ""}</span>
                      <span className="text-zinc-500">{c.expiresAt ? `use by ${fmtDay(c.expiresAt)}` : "no expiry"}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex gap-1.5">
                  <button type="button" disabled={spending} onClick={() => spendCodexReset(next.id)} className="hud-chip neon-green disabled:opacity-50">{spending ? "Resetting…" : "Yes, use my reset"}</button>
                  <button type="button" disabled={spending} onClick={() => setConfirm(null)} className="hud-chip">No, keep it</button>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between text-zinc-400">No reset credit is available right now. <button type="button" className="hud-chip" onClick={() => setConfirm(null)}>ok</button></div>
            )}
          </div>
        )}
        {note && <p role={note.kind === "err" ? "alert" : "status"} className={`mt-2 text-[10px] ${note.kind === "ok" ? "text-emerald-400" : "text-amber-400"}`}>{note.text}</p>}
      </div>
    </Widget>
  );
}

// ----------------------------------------------------------- deploy widget ----

/** One row per machine: the sha the daemon is actually running, the sha on disk (if different),
 *  and whether origin is ahead. "stale" = origin has code we have not pulled; "deploy pending"
 *  = checkout moved past the running daemon (a restart would deploy). */
type DeployRow = { id: string; name: string; self: boolean; online: boolean | null; node: boolean; deploy: DeployState | null };

export function deployTone(d: DeployState | null, online: boolean | null): { sev: "ok" | "warn" | "bad" | "off"; label: string } {
  if (!d) return { sev: "off", label: online === false ? "offline" : "no node" };
  if (d.updating) return { sev: "warn", label: "updating…" };
  if (d.error) return { sev: "bad", label: "check failed" };
  // "behind AND ahead" means the auto-updater's `git pull --ff-only` cannot converge:
  // local-only commits block the pull, so the node is stuck until someone merges, rebases or
  // force-resets by hand. Flag it as its own red state instead of the quieter "behind" label.
  if (d.behind > 0 && d.ahead > 0) return { sev: "bad", label: "diverged from origin" };
  if (d.behind > 0) return { sev: "warn", label: `${d.behind} behind origin` };
  // "ahead" without "behind" means local-only commits — the running code is not on origin and
  // no other machine has it; flag it louder than a pending pull.
  if (d.ahead > 0) return { sev: "bad", label: `${d.ahead} ahead of origin` };
  if (d.head && d.head !== d.commit) return { sev: "warn", label: "restart to deploy" };
  return { sev: "ok", label: "up to date" };
}

/** Hovered-tooltip suffix when the last update attempt failed within the last day: "last auto-update
 *  failed 23m ago: git pull failed …". Silent for a successful or absent attempt — a stale success is
 *  not useful, and a recent one is already covered by the `updating…` label. Pure, so a unit test can
 *  freeze `now`. */
export function fmtAttemptDetail(a: DeployState["lastAttempt"], now: number = Date.now()): string | null {
  if (!a || a.ok) return null;
  const ageMs = Math.max(0, now - a.at);
  if (ageMs > 24 * 60 * 60 * 1000) return null;
  const mins = Math.floor(ageMs / 60000);
  const hours = Math.floor(ageMs / 3600000);
  const ago = hours > 0 ? `${hours}h ago` : mins > 0 ? `${mins}m ago` : "just now";
  return `last auto-update failed ${ago}: ${a.detail}`;
}

function DeployWidget({ rows }: { rows: DeployRow[] }) {
  const dirty = rows.filter((r) => r.deploy && !r.deploy.updating && !r.deploy.error && (r.deploy.behind > 0 || r.deploy.ahead > 0 || (r.deploy.head && r.deploy.head !== r.deploy.commit)));
  const freshest = rows.reduce<number | null>((a, r) => (r.deploy?.checkedAt && (a == null || r.deploy.checkedAt > a) ? r.deploy.checkedAt : a), null);
  const meta = dirty.length ? `${dirty.length} drifting` : freshest ? `all up to date · checked ${fmtAgo(freshest)}` : "…";
  return (
    <Widget title="Deploy" testId="widget-deploy" meta={meta}>
      <ul className="space-y-1.5">
        {rows.map((r) => {
          const d = r.deploy;
          const tone = deployTone(d, r.online);
          const color = { ok: "led-on", warn: "led-warn", bad: "led-err", off: "led-off" }[tone.sev];
          const base = d
            ? d.updating
              ? `updating…`
              : d.error
                ? d.error
                : d.behind > 0 && d.ahead > 0
                  ? `${d.commit} · behind ${d.behind} + ahead ${d.ahead} · ff-pull refuses, resolve by hand`
                  : d.behind > 0
                    ? `${d.commit} · origin has ${d.behind} commit${d.behind === 1 ? "" : "s"}`
                    : d.ahead > 0
                      ? `${d.commit} · ${d.ahead} commit${d.ahead === 1 ? "" : "s"} not on origin · push to back up`
                      : d.head && d.head !== d.commit
                        ? `running ${d.commit} · checkout ${d.head} · restart to deploy`
                        : `${d.commit}`
            : r.online === false ? "node offline" : r.node ? "no dashboard yet" : "no Cyberdeck node";
          // A silent auto-update refusal (diverged node) gets surfaced as tooltip context so the
          // widget stops being just a snapshot: Eric can see the node has been STUCK, not just drifted.
          const attempt = d ? fmtAttemptDetail(d.lastAttempt) : null;
          const detail = attempt ? `${base} · ${attempt}` : base;
          return (
            <li key={r.id} className="flex items-center gap-2 text-[11px]" data-testid={`deploy-${r.name.toLowerCase()}`}>
              <span className={`led ${color}`} />
              <span className="min-w-0 flex-1 truncate">
                <span className="text-zinc-200">{r.name}</span>
                {r.self && <span className="ml-1.5 text-[10px] text-emerald-400">this machine</span>}
              </span>
              <span className={`shrink-0 font-mono tabular-nums text-[10px] ${tone.sev === "ok" ? "text-zinc-500" : tone.sev === "warn" ? "text-amber-400" : tone.sev === "bad" ? "text-red-400" : "text-zinc-600"}`} title={detail}>
                {tone.label}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[10px] leading-relaxed text-zinc-500">The fleet auto-updates hourly and nudges peers that differ. Drift here means a push to main has not reached a machine yet.</p>
    </Widget>
  );
}

// ---------------------------------------------------------------- node card ----

function NodeCard(props: { name: string; subtitle: string; online: boolean; status: NodeStatus | null; isSelf?: boolean; onBrowse?: () => void; onTerminal?: () => void; onDesktop?: () => void; onRepos?: () => void; onUnpair?: () => void; testId?: string }) {
  const s = props.status;
  return (
    <div className="hud-card p-4" data-testid={props.testId}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className={`rounded-lg p-2 ${props.online ? "bg-emerald-500/10 text-emerald-400" : "bg-zinc-800 text-zinc-500"}`}>
            <ServerIcon size={18} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-zinc-100">
              {props.name}
              {props.isSelf && <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">this machine</span>}
            </div>
            <div className="truncate text-[11px] text-zinc-500">
              {s?.commit && (
                <span className={`mr-1.5 rounded px-1 font-mono text-[10px] ${s.updating ? "bg-amber-500/15 text-amber-400" : "bg-zinc-800 text-zinc-400"}`} title="software version (git commit)">
                  {s.updating ? "updating…" : s.commit}
                </span>
              )}
              {props.subtitle}
            </div>
          </div>
        </div>
        <span className={`hud-badge mt-1 flex items-center gap-1.5 ${props.online ? "neon-green" : "text-zinc-500"}`}>
          <span className={`led ${props.online ? "led-on" : "led-off"}`} />
          {props.online ? "online" : "offline"}
        </span>
      </div>

      {s && (
        <div className="mt-3 grid grid-cols-4 gap-2 text-center">
          {[
            ["repos", s.repos ?? 0, "text-zinc-200"],
            ["at risk", s.atRisk ?? 0, s.atRisk ? "text-red-400" : "text-emerald-400"],
            ["attention", s.attention ?? 0, s.attention ? "text-amber-400" : "text-emerald-400"],
            ["junk", s.junkBytes ? fmtBytes(s.junkBytes) : "0", "text-zinc-400"],
          ].map(([label, value, cls]) => (
            <div key={String(label)} className="rounded-sm bg-zinc-950/70 px-1 py-2">
              <div className={`hud-stat ${cls}`}>{String(value)}</div>
              <div className="hud-label mt-1">{String(label)}</div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {props.onRepos && (
          <button onClick={props.onRepos} disabled={!props.online} data-testid="card-repos" title={`${props.name}'s repos and data`} className="flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">
            <GitIcon size={13} /> Repos
          </button>
        )}
        {props.onBrowse && (
          <button onClick={props.onBrowse} disabled={!props.online} data-testid="card-files" title={`browse ${props.name}'s files`} className="flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">
            <FolderIcon size={13} /> Files
          </button>
        )}
        {props.onTerminal && (
          <button onClick={props.onTerminal} disabled={!props.online} data-testid="card-shell" title={`sessions on ${props.name}`} className="flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">
            <TerminalIcon size={13} /> Shell
          </button>
        )}
        {props.onDesktop && (
          <button onClick={props.onDesktop} disabled={!props.online} title={`Open ${props.name}'s desktop`} className="flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">
            <GridIcon size={13} /> Desktop
          </button>
        )}
        {props.onUnpair && (
          <button onClick={props.onUnpair} className="ml-auto rounded-lg px-2.5 py-1.5 text-[11px] text-zinc-600 hover:bg-red-950/40 hover:text-red-400">
            Unpair
          </button>
        )}
      </div>
    </div>
  );
}

// --------------------------------------------------------------------- home ----

type CaseworkPairing = { url: string; key: string; link: string; qr: string; devices: { id: string; info?: { name?: string; model?: string } }[]; desk?: { url: string; secure: boolean; qr: string } };
const qrBox = (svg: string, testId: string) => <div data-testid={testId} className="shrink-0 rounded-lg border border-cyan-900/60 bg-[#e8fbff] p-1" dangerouslySetInnerHTML={{ __html: svg.replace(/width="\d+" height="\d+"/, 'width="168" height="168"') }} />;
/** Pairing card: the Casework Desk iPad/iPhone app (scan the QR, or type URL + key, in its Server settings) and, beside it, the web Desk for any phone browser. */
/** This machine's speakers: the same control the buoy remote has, from any browser. */
function SoundWidget({ nodeName }: { nodeName: string }) {
  const { state } = useAudio(10_000);
  const meta = state ? (state.available ? `${nodeName}${state.device ? ` · ${state.device}` : ""}` : state.reason ?? "unavailable") : "…";
  return (
    <Widget title="Sound" testId="widget-sound" meta={meta}>
      <VolumeControl />
    </Widget>
  );
}
function CaseworkCard() {
  const [pairing, setPairing] = useState<CaseworkPairing | null>(null);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState("");
  const load = async () => {
    try { setPairing(await api<CaseworkPairing>(`/api/casework/pairing?url=${encodeURIComponent(await pairingOrigin())}`)); setErr(""); }
    catch (e) { setErr(e instanceof ApiError && e.status === 403 ? "sign in with the token or over the tailnet to see the pairing key" : String(e)); }
  };
  useEffect(() => { void load(); const t = setInterval(() => void load(), 15_000); return () => clearInterval(t); }, []);
  const copy = async (what: string, value: string) => { try { await navigator.clipboard.writeText(value); setCopied(what); setTimeout(() => setCopied(""), 1500); } catch {} };
  return (
    <div className="mt-3 hud-card p-4" data-testid="casework-card">
      <div className="flex flex-wrap items-start gap-5">
        {pairing ? qrBox(pairing.qr, "casework-qr") : null}
        <div className="min-w-0 flex-1">
          <div className="hud-label neon">iPad / iPhone client</div>
          <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
            In Casework Desk open <span className="text-zinc-300">Server settings</span> and scan this code, or enter the address and key by hand. The key only reaches the screens the app needs; it is not the node token.
          </p>
          {err ? <div className="mt-2 text-[11px] text-red-400">{err}</div> : null}
          {pairing ? (
            <div className="mt-3 flex flex-col gap-1.5 font-mono text-[11px]">
              <div className="flex items-center gap-2"><span className="w-12 text-zinc-500">url</span><span className="truncate text-zinc-200">{pairing.url}</span><button onClick={() => copy("url", pairing.url)} className="hud-chip">{copied === "url" ? "copied" : "copy"}</button></div>
              <div className="flex items-center gap-2"><span className="w-12 text-zinc-500">key</span><span className="truncate text-zinc-200">{pairing.key}</span><button onClick={() => copy("key", pairing.key)} className="hud-chip">{copied === "key" ? "copied" : "copy"}</button></div>
              <div className="flex items-center gap-2"><span className="w-12 text-zinc-500">link</span><button onClick={() => copy("link", pairing.link)} className="hud-chip">{copied === "link" ? "copied" : "copy pairing link"}</button>
                <button onClick={async () => { if (!(await confirmAction("Rotate the Casework key? Paired devices must re-pair."))) return; await post("/api/casework/rotate", {}); await load(); }} className="hud-chip text-red-300">rotate key</button></div>
              <div className="mt-1 text-zinc-500">devices: {pairing.devices.length ? pairing.devices.map((d) => d.info?.name ?? d.info?.model ?? d.id.slice(0, 8)).join(", ") : "none connected"}</div>
            </div>
          ) : null}
        </div>
        {pairing?.desk ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-start gap-5 border-zinc-800 lg:border-l lg:pl-5" data-testid="desk-pairing">
            {qrBox(pairing.desk.qr, "desk-qr")}
            <div className="min-w-0 flex-1">
              <div className="hud-label neon">Phone · Desk</div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                Scan with the phone camera, sign in, then <span className="text-zinc-300">Share → Add to Home Screen</span>: one tap opens TALK with the fleet's Seed agent.
              </p>
              <div className="mt-3 flex items-center gap-2 font-mono text-[11px]">
                <a href={pairing.desk.url} className="truncate text-sky-300 hover:underline">{pairing.desk.url}</a>
                <button onClick={() => copy("desk", pairing.desk!.url)} className="hud-chip">{copied === "desk" ? "copied" : "copy"}</button>
              </div>
              {pairing.desk.secure ? null : (
                <div className="mt-2 text-[11px] text-amber-400" data-testid="desk-insecure">
                  Not https: phone browsers keep the microphone off here. Run <span className="font-mono">cyberdeck serve</span> to publish this node on the tailnet.
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Home({ params, onLocked }: { params: URLSearchParams; onLocked: () => void }) {
  const [info, setInfo] = useState<FleetInfo | null>(null);
  const [selfStatus, setSelfStatus] = useState<NodeStatus | null>(null);
  // Deck widgets: from this node, else the first peer with the checkout. undefined = not answered yet,
  // null = no machine has a Deck repo
  const { overview: deckOverview, source: deckSource, error: deckError } = useOverview(onLocked, 30_000);
  const control: typeof deckOverview | undefined = deckOverview ?? (deckError ? null : undefined);
  const [dash, setDash] = useState<Dashboard | null>(null);
  /** Dashboards of the paired nodes, by node id. */
  const [peerDash, setPeerDash] = useState<Record<string, Dashboard>>({});
  const [code, setCode] = useState<PairingCode | null>(null);
  const [peerUrl, setPeerUrl] = useState("");
  const [peerCode, setPeerCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Home shows the whole fleet: this node's own numbers, and every paired node's through
  // `/api/nodes/:id/proxy/...`. Each row is labelled with the machine that answered.
  const load = async () => {
    try {
      const [f, s] = await Promise.all([api<FleetInfo>("/api/fleet/nodes"), api<NodeStatus>("/api/status")]);
      setInfo(f);
      setSelfStatus(s);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onLocked();
    }
  };
  // The dashboard is heavier (usage APIs, df); poll it on its own, slower clock.
  const loadDash = async () => {
    try {
      setDash(await api<Dashboard>("/api/dashboard"));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onLocked();
    }
    try {
      const f = await api<FleetInfo>("/api/fleet/nodes");
      setInfo(f);
      const entries = await Promise.all(f.nodes.filter((n) => n.online).map(async (n) => [n.id, await api<Dashboard>(`/api/nodes/${n.id}/proxy/dashboard`).catch(() => null)] as const));
      setPeerDash(Object.fromEntries(entries.filter((e): e is readonly [string, Dashboard] => e[1] != null)));
    } catch {}
  };

  useEffect(() => {
    load();
    loadDash();
    const iv = setInterval(load, 15_000);
    const iv2 = setInterval(loadDash, 60_000);
    return () => {
      clearInterval(iv);
      clearInterval(iv2);
    };
  }, []);

  /** A machine card's buttons open that machine's view: the link names the node (Data filters to it). */
  const goto = (id: string, _name: string, view: string) => {
    navigate(view, { node: view === "data" ? id || "self" : id || undefined });
  };

  const pair = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await post<{ paired: { name: string } }>("/api/fleet/pair", { url: peerUrl.trim(), code: peerCode.trim() });
      setMsg({ kind: "ok", text: `Paired with ${res.paired.name}. It can now be managed from here (and vice versa).` });
      setPeerUrl("");
      setPeerCode("");
      load();
      refreshNodes();
    } catch (err) {
      setMsg({ kind: "err", text: String(err instanceof Error ? err.message : err) });
    } finally {
      setBusy(false);
    }
  };

  const selfName = info?.self.name ?? "local";
  // Every machine in the fleet: this node, each paired node (online or not), then the hosts the
  // Deck manifest lists that run no Cyberdeck node (their numbers are unknown, but they are shown).
  type Machine = { id: string; name: string; self: boolean; node: boolean; online: boolean | null; dash: Dashboard | null; kind?: string };
  const machines: Machine[] = [
    { id: "", name: selfName, self: true, node: true, online: true, dash },
    ...(info?.nodes ?? []).map((n) => ({ id: n.id, name: n.name, self: false, node: true, online: n.online, dash: n.online ? peerDash[n.id] ?? null : null })),
  ];
  for (const h of control?.status?.hosts ?? []) {
    const known = machines.find((m) => m.name.toLowerCase() === h.name.toLowerCase());
    if (known) known.kind = h.kind;
    else machines.push({ id: `host:${h.name}`, name: h.name, self: false, node: false, online: h.online, dash: null, kind: h.kind });
  }
  const reporting = machines.filter((m) => m.dash);
  const sum = (f: (d: Dashboard) => number) => reporting.reduce((a, m) => a + f(m.dash!), 0);

  // limits belong to the account: take them from this node, or from the first machine that is signed in
  const usageFrom = (tool: "claude" | "codex") => {
    const m = reporting.find((x) => x.dash!.usage[tool].available && x.dash!.usage[tool].source === "api") ?? reporting.find((x) => x.dash!.usage[tool].available) ?? machines[0];
    return { m, usage: m.dash?.usage[tool] };
  };
  const cc = usageFrom("claude");
  const cx = usageFrom("codex");
  const refreshUsage = (m: Machine) => async () => {
    const fresh = await apiOn<Dashboard>(m.id, "/api/dashboard?fresh=1");
    if (m.self) setDash(fresh); else setPeerDash((p) => ({ ...p, [m.id]: fresh }));
  };

  const r = reporting.length
    ? {
        safe: sum((d) => d.redundancy.safe), attention: sum((d) => d.redundancy.attention), atRisk: sum((d) => d.redundancy.atRisk),
        remoteless: sum((d) => d.redundancy.remoteless), dirty: sum((d) => d.redundancy.dirty), unpushed: sum((d) => d.redundancy.unpushed),
        exposedBytes: sum((d) => d.redundancy.exposedBytes), dataBytes: sum((d) => d.redundancy.dataBytes), dataCacheBytes: sum((d) => d.redundancy.dataCacheBytes),
        lastScanAt: reporting.reduce<number | null>((a, m) => (m.dash!.redundancy.lastScanAt && (a == null || m.dash!.redundancy.lastScanAt > a) ? m.dash!.redundancy.lastScanAt : a), null),
      }
    : undefined;
  const b = dash?.backup;
  const disks = machines.filter((m) => m.node).flatMap((m) => (m.dash ? m.dash.disks.map((d) => ({ m, d: d as Dashboard["disks"][number] | null })) : [{ m, d: null }]));
  const volumes = disks.filter((x) => x.d).length;
  // prompts per day, summed over every reporting machine
  const activity = (() => {
    const days = new Map<string, { date: string; cc: number; cx: number }>();
    for (const m of reporting) for (const a of m.dash!.activity) { const row = days.get(a.date) ?? { date: a.date, cc: 0, cx: 0 }; row.cc += a.cc; row.cx += a.cx; days.set(a.date, row); }
    return [...days.values()].sort((x, y) => x.date.localeCompare(y.date));
  })();
  const svcRows = control?.services?.rows ?? [];
  const svcByHost = new Map<string, typeof svcRows>();
  for (const row of svcRows) svcByHost.set(row.host, [...(svcByHost.get(row.host) ?? []), row]);
  const svcDown = svcRows.filter((x) => x.ok === false).length;
  const todoEntries = (control?.todo.sections ?? []).flatMap((s) => s.entries).slice(0, 4);
  const openTasks = control?.collab.tasks.filter((t) => t.status === "open").length ?? 0;
  const running = control?.collab.runs.filter((x) => x.status === "running").length ?? 0;
  const exposure = r ? r.remoteless + r.unpushed : 0;

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="flex items-baseline justify-between">
          <div>
            <h1 className="neon text-lg font-semibold uppercase tracking-[0.15em]">Home</h1>
            <p className="mt-0.5 text-xs text-zinc-500">Limits, safety and activity across the deck. Every widget leads to its view.</p>
          </div>
          {dash && <span className="text-[10px] text-zinc-600">updated {fmtAgo(dash.at)}</span>}
        </div>

        <ProbeFleet peers={info?.nodes ?? null} />
        <NetworkMap params={params} />

        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="dashboard">
          {/* Ion first: the agent that develops Seed, watched by cc on Clipper (asked of the machine the Deck is read from) */}
          {control !== undefined && control !== null && <IonWidget node={deckSource?.node ?? ""} />}
          {/* row 1: usage, backup */}
          <UsageWidget title="Claude Code + Fable" usage={cc.usage} testId="widget-claude" node={cc.m.id} nodeName={cc.m.name} isSelf={cc.m.self} onRefresh={refreshUsage(cc.m)} />
          <UsageWidget title="Codex" usage={cx.usage} testId="widget-codex" node={cx.m.id} nodeName={cx.m.name} isSelf={cx.m.self} onRefresh={refreshUsage(cx.m)} />

          <Widget title="Backup" tone={b?.configured ? "cyan" : "magenta"} testId="widget-backup" onClick={() => navigate("data")} meta={b ? (b.lastSnapshotAt ? `last snapshot ${fmtAgo(b.lastSnapshotAt)}` : "no snapshots") : "…"}>
            <div className="flex items-center gap-2 text-[11px]">
              <span className={`led ${b?.configured ? (b.lastSnapshotAt ? "led-on" : "led-warn") : "led-off"}`} />
              <span className="text-zinc-200">{b ? (b.configured ? `${b.targets.length} target${b.targets.length === 1 ? "" : "s"} configured` : "not configured") : "…"}</span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              {[
                ["protected", b ? fmtBytes(b.protectedBytes) : "—", "text-zinc-400"],
                ["exposed", r ? fmtBytes(r.exposedBytes) : "—", r?.exposedBytes ? "text-amber-400" : "text-emerald-400"],
                ["single-copy repos", r ? String(exposure) : "—", exposure ? "text-red-400" : "text-emerald-400"],
              ].map(([label, value, cls]) => (
                <div key={label} className="rounded-sm bg-zinc-950/70 px-1 py-2">
                  <div className={`hud-stat ${cls}`}>{value}</div>
                  <div className="hud-label mt-1">{label}</div>
                </div>
              ))}
            </div>
            {b?.targets.length ? (
              <ul className="mt-3 space-y-1 text-[11px]">
                {b.targets.map((t) => (
                  <li key={t.node} className="flex justify-between text-zinc-300">
                    <span>{t.node}</span>
                    <span className="text-zinc-500">{t.lastSnapshotAt ? fmtAgo(t.lastSnapshotAt) : "never"}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="mt-3 text-[10px] leading-relaxed text-zinc-500">{b?.note ?? ""}</p>
          </Widget>

          {/* row 2: storage, repo safety, activity */}
          <Widget title="Storage" testId="widget-storage" meta={volumes ? `${volumes} volume${volumes === 1 ? "" : "s"} · ${machines.filter((m) => m.node).length} machines` : "…"}>
            {disks.map(({ m, d }) => d ? (
              <button type="button" key={`${m.id}:${d.filesystem}:${d.mount}`} data-testid="storage-item" className="block w-full rounded-sm text-left hover:bg-zinc-800/70 focus-visible:outline focus-visible:outline-sky-400" onClick={() => navigate("storage", storageRoute(m.id, d))} aria-label={`View ${m.name} storage ${d.mount} (${d.filesystem})`}>
                <Meter
                  label={<span>{m.name} <span className="text-zinc-500">{d.mount}</span></span>}
                  percent={d.percent}
                  sev={d.poolHealth && d.poolHealth !== "ONLINE" ? "bad" : severity(d.percent, 80, 92)}
                  right={<span>{d.poolHealth && d.poolHealth !== "ONLINE" && <span className="text-red-400">{d.poolHealth} · </span>}{fmtBytes(d.freeBytes)} free <span className="text-zinc-600">of {fmtBytes(d.totalBytes)}</span>{fillsIn(d.trend?.daysLeft) && <span className={d.trend!.daysLeft! < 14 ? "text-amber-400" : "text-zinc-500"} title={`losing ${fmtBytes(d.trend!.lossPerDay)} a day over the last ${d.trend!.spanDays} days`}> · full {fillsIn(d.trend?.daysLeft)}</span>}</span>}
                />
              </button>
            ) : (
              <Meter key={m.id} label={<span className="text-zinc-500">{m.name}</span>} percent={null} right={m.self ? "…" : m.online ? "no data yet" : "offline"} />
            ))}
          </Widget>

          <Widget title="Repo safety" testId="widget-redundancy" meta={r?.lastScanAt ? `${reporting.length} machine${reporting.length === 1 ? "" : "s"} · scanned ${fmtAgo(r.lastScanAt)}` : "no scan yet"} onClick={() => navigate("data")}>
            <StackBar
              parts={[
                { label: "safe", value: r?.safe ?? 0, color: HUD.green },
                { label: "attention", value: r?.attention ?? 0, color: HUD.amber },
                { label: "at risk", value: r?.atRisk ?? 0, color: HUD.red },
              ]}
            />
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              {[
                ["remote-less", r?.remoteless ?? 0, r?.remoteless ? "text-red-400" : "text-emerald-400"],
                ["dirty", r?.dirty ?? 0, r?.dirty ? "text-amber-400" : "text-emerald-400"],
                ["unpushed", r?.unpushed ?? 0, r?.unpushed ? "text-amber-400" : "text-emerald-400"],
              ].map(([label, value, cls]) => (
                <div key={String(label)} className="rounded-sm bg-zinc-950/70 px-1 py-2">
                  <div className={`hud-stat ${cls}`}>{String(value)}</div>
                  <div className="hud-label mt-1">{String(label)}</div>
                </div>
              ))}
            </div>
            <ul className="mt-2 space-y-0.5 text-[10px]">
              {reporting.map((m) => { const x = m.dash!.redundancy; return (
                <li key={m.id} className="flex justify-between gap-2 text-zinc-400">
                  <span className="truncate">{m.name}</span>
                  <span className="shrink-0 font-mono tabular-nums">{x.repos} repos · <span className={x.atRisk ? "text-red-400" : "text-zinc-500"}>{x.atRisk} at risk</span> · <span className={x.attention ? "text-amber-400" : "text-zinc-500"}>{x.attention} attention</span></span>
                </li>
              ); })}
            </ul>
            {r && <div className="mt-2 text-[10px] text-zinc-500">user data {fmtBytes(r.dataBytes)} · caches {fmtBytes(r.dataCacheBytes)}</div>}
          </Widget>

          <Widget title="Agent activity" testId="widget-activity" meta={`prompts · ${activity.length || 14} days · ${reporting.length > 1 ? `${reporting.length} machines` : selfName}`} onClick={() => navigate("agents")}>
            <DayBars
              days={activity}
              series={[
                { key: "cc", label: "cc", color: HUD.cyan },
                { key: "cx", label: "cx", color: HUD.magenta },
              ]}
            />
          </Widget>

          {/* row 3: control, services, handoff */}
          <Widget title="Control" testId="control-card" onClick={() => navigate("projects")} meta={control ? `deck ${control.status?.repo.branch ?? ""}${control.status?.repo.dirty ? ` · ${control.status.repo.dirty} dirty` : ""}${deckSource?.node ? ` · read from ${deckSource.nodeName}` : ""}` : control === null ? "no machine has a deck repo" : "loading…"}>
            <div className="grid grid-cols-2 gap-2 text-center">
              {[
                ["projects", control?.projects.length ?? "—", "projects", "text-zinc-200"],
                ["handoff", control?.status?.handoffOpen ?? "—", "projects", "text-amber-400"],
                ["tasks open · running", control ? `${openTasks} · ${running}` : "—", "agents", "text-sky-400"],
                ["services down", control?.services ? svcDown : "—", "services", svcDown ? "text-red-400" : "text-emerald-400"],
              ].map(([label, value, view, cls]) => (
                <button key={String(label)} onClick={() => navigate(String(view))} className="hud-row rounded-sm bg-zinc-950/70 px-1 py-2">
                  <div className={`hud-stat ${cls}`}>{String(value)}</div>
                  <div className="hud-label mt-1">{String(label)}</div>
                </button>
              ))}
            </div>
          </Widget>

          <Widget title="Services" testId="widget-services" onClick={() => navigate("services")} meta={control?.services?.probedAt ? `probed ${fmtAgo(Date.parse(control.services.probedAt))} · ${svcDown ? `${svcDown} down` : "all up"}` : "no probe yet"}>
            {svcByHost.size === 0 && <div className="text-[11px] text-zinc-500">{control === undefined ? "loading…" : "No services probed yet."}</div>}
            <ul className="space-y-1.5">
              {[...svcByHost.entries()].map(([host, rows]) => (
                <li key={host} className="flex items-center gap-2 text-[11px]">
                  <span className="w-20 shrink-0 truncate text-zinc-300">{host}</span>
                  <span className="flex flex-wrap gap-1">
                    {rows.map((row) => (
                      <button key={row.service} title={`${row.service} · ${row.state}${row.error ? ` · ${row.error}` : ""}`} onClick={() => navigate("services", { host, service: row.service })} className="flex h-4 w-4 items-center justify-center rounded-sm hover:bg-zinc-800">
                        <span className={`led ${row.ok === false ? "led-err" : row.ok ? "led-on" : "led-off"}`} />
                      </button>
                    ))}
                  </span>
                  <span className="ml-auto font-mono text-[10px] tabular-nums text-zinc-500">{rows.filter((x) => x.ok).length}/{rows.length}</span>
                </li>
              ))}
            </ul>
          </Widget>

          <Widget title="Handoff" testId="widget-handoff" onClick={() => navigate("projects")} meta={control ? `${control.status?.handoffOpen ?? 0} open` : ""}>
            {todoEntries.length === 0 && <div className="text-[11px] text-zinc-500">{control ? "Nothing in the handoff." : control === null ? "No machine has a Deck repo configured." : "loading…"}</div>}
            <ul className="space-y-2">
              {todoEntries.map((e, i) => (
                <li key={i} className="text-[11px] leading-snug">
                  <span className="mr-1.5 font-mono text-[10px] text-zinc-500">{e.date}</span>
                  <span className="text-zinc-300">{e.text.replace(/\*\*/g, "").slice(0, 110)}{e.text.length > 110 ? "…" : ""}</span>
                </li>
              ))}
            </ul>
          </Widget>

          <SoundWidget nodeName={selfName} />

          <DeployWidget
            rows={machines.filter((m) => m.node).map((m) => ({ id: m.id || "self", name: m.name, self: m.self, online: m.online, node: m.node, deploy: m.dash?.deploy ?? null }))}
          />

          {/* row 4: every machine */}
          <Widget title="Systems" testId="widget-system" className="md:col-span-2 xl:col-span-3" meta={`${machines.filter((m) => m.online).length}/${machines.length} machines up`}>
            <div className="grid gap-x-6 gap-y-1 md:grid-cols-2 xl:grid-cols-3">
              {machines.map((m) => { const sy = m.dash?.system; const disk = m.dash?.disks[0]; return (
                <div key={m.id} className="py-1" data-testid={`system-${m.name.toLowerCase()}`}>
                  <div className="flex items-baseline justify-between gap-2 text-[11px]">
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-zinc-200"><span className={`led ${m.online ? "led-on" : m.online === false ? "led-err" : "led-off"}`} />{m.name}{m.self && <span className="text-[10px] text-emerald-400">this machine</span>}{m.kind && <span className="text-[10px] text-zinc-600">{m.kind}</span>}</span>
                    <span className="shrink-0 text-[10px] text-zinc-500">{sy ? `up ${fmtDuration(sy.uptimeSec)} · ${sy.cpus} cpus` : !m.node ? (m.online ? "reachable · no Cyberdeck node" : m.online === false ? "unreachable · no Cyberdeck node" : "no Cyberdeck node") : m.online ? "…" : "offline"}</span>
                  </div>
                  {sy && (
                    <>
                      <Meter label="load" percent={Math.min(100, Math.round((sy.load[0] / sy.cpus) * 100))} right={sy.load[0].toFixed(2)} />
                      <Meter label="memory" percent={Math.round(((sy.totalMem - sy.freeMem) / sy.totalMem) * 100)} right={`${fmtBytes(sy.totalMem - sy.freeMem)} of ${fmtBytes(sy.totalMem)}`} />
                      {disk && <Meter label="disk" percent={disk.percent} sev={severity(disk.percent, 80, 92)} right={`${fmtBytes(disk.freeBytes)} free`} />}
                    </>
                  )}
                </div>
              ); })}
            </div>
          </Widget>
        </div>

        {/* machines */}
        <h2 className="hud-label neon mt-8">Machines</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <NodeCard
            name={info?.self.name ?? "…"}
            subtitle={info?.self.urls.join("  ·  ") || "no LAN address"}
            online
            isSelf
            testId="self-card"
            status={selfStatus}
            onRepos={() => goto("", "", "data")}
            onBrowse={() => goto("", "", "files")}
            onTerminal={() => goto("", "", "term")}
            onDesktop={() => goto("", "", "desktop")}
          />
          {info?.nodes.map((n) => (
            <NodeCard
              key={n.id}
              testId={`node-card-${n.name.toLowerCase()}`}
              name={n.name}
              subtitle={`${n.transport === "probe" ? "Via Probe · " + (n.online ? "reachable" : n.error ?? "unreachable") : n.url} · paired ${fmtAgo(n.added_at)}${n.last_seen ? ` · seen ${fmtAgo(n.last_seen)}` : ""}`}
              online={n.online}
              status={n.status}
              onRepos={() => goto(n.id, n.name, "data")}
              onBrowse={() => goto(n.id, n.name, "files")}
              onTerminal={() => goto(n.id, n.name, "term")}
              onDesktop={() => goto(n.id, n.name, "desktop")}
              onUnpair={async () => {
                await api(`/api/fleet/nodes/${n.id}`, { method: "DELETE" });
                load();
                refreshNodes();
              }}
            />
          ))}
        </div>

        {/* pairing */}
        <h2 className="hud-label neon-magenta mt-8">Add a machine</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="hud-card p-4">
            <div className="hud-label neon">On this machine</div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
              Generate a pairing code, then enter it (with one of the addresses below) on the other machine's Home page.
            </p>
            {code ? (
              <div className="mt-3">
                <div className="neon-green text-center font-mono text-3xl font-bold tracking-[0.3em]" data-testid="pairing-code">
                  {code.code}
                </div>
                <div className="mt-2 text-center text-[11px] text-zinc-500">
                  valid 5 min · reach me at <span className="font-mono text-zinc-300">{code.urls.join("  or  ") || "…"}</span>
                </div>
              </div>
            ) : (
              <button onClick={async () => setCode(await post<PairingCode>("/api/fleet/pairing/start", {}))} data-testid="show-code-btn" className="mt-3 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white hover:bg-emerald-500">
                Show pairing code
              </button>
            )}
          </div>

          <div className="hud-card p-4">
            <div className="hud-label neon">Pair with another machine</div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">Enter the other machine's address and the code shown on its Home page.</p>
            <form
              className="mt-3 flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                pair();
              }}
            >
              <input value={peerUrl} onChange={(e) => setPeerUrl(e.target.value)} placeholder="http://192.168.1.20:4777" data-testid="pair-url" className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-zinc-500" />
              <div className="flex gap-2">
                <input value={peerCode} onChange={(e) => setPeerCode(e.target.value)} placeholder="6-digit code" data-testid="pair-code" className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs tracking-widest text-zinc-100 outline-none focus:border-zinc-500" />
                <button disabled={busy || !peerUrl || !peerCode} data-testid="pair-submit" className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-white disabled:opacity-40">
                  {busy ? "Pairing…" : "Pair"}
                </button>
              </div>
            </form>
            {msg && (
              <div className={`mt-2 text-[11px] ${msg.kind === "ok" ? "text-emerald-400" : "text-red-400"}`} data-testid="pair-msg">
                {msg.text}
              </div>
            )}
          </div>
        </div>

        <h2 className="hud-label neon-magenta mt-8">Casework Desk</h2>
        <CaseworkCard />

        <p className="mt-6 text-[10px] leading-relaxed text-zinc-600">
          Pairing exchanges access tokens directly between the two machines over your local network, gated by the one-time code. Only pair on networks you trust. Remote machines are reached through this node — no ports are opened to the internet.
        </p>
      </div>
    </div>
  );
}
