// Ion health for the home dashboard: GET /api/ion.
//
// Ion is the Seed agent that develops Seed. cc oversees it from Clipper with two Deck routines,
// `ion-overseer` (hourly) and `ion-cc-worker` (every 2 h); see Deck `routines/ion-overseer.md`.
// This module combines three sources, each optional:
//   1. the overseer's snapshot `<fleetDir>/handoff/routines/ion-overseer/health.json` (its verdict per
//      area and what needs Eric), synced through the Deck repo;
//   2. each routine's `LAST.md` (status and time of its last run), synced the same way;
//   3. Ion's work table, read live from the public seedteamtalks Query API (no key).
// The verdict is the overseer's, made stricter by facts this module can check itself: a silent or
// failing overseer, blocked items, items failing repeatedly.
import type { Hono } from "hono";
import { existsSync, readFileSync, statSync } from "fs";
import { join } from "path";

export const ION_SPACE = "z6MkuBbsB1HbSNXLvJCRCrPhimY6g7tzhr4qvcYKPuSZzhno";
export const ION_SITE = "https://seedteamtalks.hyper.media";
export const ION_CACHE_MS = 60_000;
/** The overseer runs hourly; after this long without a run its silence is itself a fault. */
export const OVERSEER_STALE_MS = 150 * 60_000;
/** The worker runs every 2 h and may take almost 2 h; after this long it counts as silent. */
export const WORKER_STALE_MS = 5 * 3600_000;

export type Tone = "green" | "amber" | "red" | "unknown";

/** The overseer's snapshot, written each run (schema in Deck `routines/ion-overseer.md`). */
export type OverseerSnapshot = {
  generatedAt: string;
  run?: string;
  status: Tone;
  headline: string;
  areas: { name: string; status: Tone; note: string }[];
  needsEric: { title: string; url?: string; what: string; waitingHours?: number }[];
  findingsOpen?: number;
};

export type RoutineLast = { status: "ok" | "blocked" | "failed" | "running" | string; at: number | null; host: string | null; run: string | null; summary: string };

export type WorkItem = { slug: string; name: string; state: string; worker: "ion" | "cc"; priority: string | null; failures: number; nextStep: string; url: string };
export type WorkSummary = { counts: Record<string, number>; cc: Record<string, number>; attention: WorkItem[]; fetchedAt: number; error?: string };

export type IonHealth = {
  at: number;
  tone: Tone;
  headline: string;
  reasons: string[];
  overseer: { last: RoutineLast | null; snapshot: OverseerSnapshot | null; snapshotAgeMs: number | null };
  worker: { last: RoutineLast | null };
  work: WorkSummary | null;
  links: { oversight: string; guide: string; work: string; scheduler: string; review: string };
};

const OPEN_STATES = ["running", "queued", "waiting", "blocked"];

/** `LAST.md` first line, as `deck routine run` writes it: `<status> YYYY-MM-DD HH:MM on <host> — run <id>`. */
export function parseRoutineLast(text: string, mtimeMs: number | null = null): RoutineLast | null {
  const lines = text.split("\n");
  const m = lines[0]?.match(/^(\w+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s+on\s+(\S+)(?:\s+\S+\s+run\s+(\S+))?/);
  if (!m) return null;
  // The stamp is the writer's local wall time without a zone, so the file's mtime is the reliable clock.
  const parsed = Date.parse(`${m[2]}T${m[3]}:00`);
  const at = mtimeMs ?? (Number.isFinite(parsed) ? parsed : null);
  return { status: m[1], at, host: m[4], run: m[5] ?? null, summary: lines.slice(1).join("\n").trim().slice(0, 600) };
}

const TONES: Tone[] = ["green", "amber", "red", "unknown"];
const asTone = (v: unknown): Tone => (TONES.includes(v as Tone) ? (v as Tone) : "unknown");

/** Validates the overseer's snapshot; anything malformed is dropped rather than shown wrong. */
export function parseSnapshot(json: unknown): OverseerSnapshot | null {
  if (!json || typeof json !== "object") return null;
  const j = json as Record<string, unknown>;
  if (typeof j.generatedAt !== "string" || typeof j.headline !== "string") return null;
  const areas = Array.isArray(j.areas) ? j.areas : [];
  const needs = Array.isArray(j.needsEric) ? j.needsEric : [];
  return {
    generatedAt: j.generatedAt,
    run: typeof j.run === "string" ? j.run : undefined,
    status: asTone(j.status),
    headline: j.headline.slice(0, 300),
    areas: areas.filter((a: any) => a && typeof a.name === "string").slice(0, 12).map((a: any) => ({ name: String(a.name), status: asTone(a.status), note: String(a.note ?? "").slice(0, 300) })),
    needsEric: needs.filter((n: any) => n && typeof n.title === "string").slice(0, 30).map((n: any) => ({ title: String(n.title), url: typeof n.url === "string" && /^https:\/\//.test(n.url) ? n.url : undefined, what: String(n.what ?? "").slice(0, 300), waitingHours: typeof n.waitingHours === "number" ? n.waitingHours : undefined })),
    findingsOpen: typeof j.findingsOpen === "number" ? j.findingsOpen : undefined,
  };
}

/** Query API rows → counts by state (all, and cc's share) and the items that need a look. */
export function summarizeWork(rows: any[], fetchedAt = Date.now()): WorkSummary {
  const counts: Record<string, number> = {};
  const cc: Record<string, number> = {};
  const attention: WorkItem[] = [];
  for (const r of rows) {
    const m = (r && r.metadata) || {};
    const state = String(m.State ?? "");
    if (!state) continue;
    counts[state] = (counts[state] ?? 0) + 1;
    const worker = String(m.Worker ?? "").trim().toLowerCase() === "cc" ? "cc" : "ion";
    if (worker === "cc") cc[state] = (cc[state] ?? 0) + 1;
    const failures = Number(m.Failures) || 0;
    const path: string[] = Array.isArray(r.id?.path) ? r.id.path : [];
    const slug = path[path.length - 1] ?? String(r.id?.id ?? "");
    if (OPEN_STATES.includes(state) && (state === "blocked" || failures > 0 || (worker === "cc" && state !== "waiting"))) {
      attention.push({ slug, name: String(m.name ?? slug), state, worker, priority: m.Priority ? String(m.Priority) : null, failures, nextStep: String(m.NextStep ?? "").slice(0, 240), url: `${ION_SITE}/${path.join("/") || `ion/work/${slug}`}` });
    }
  }
  const rank = (i: WorkItem) => (i.state === "blocked" ? 0 : i.failures > 0 ? 1 : 2);
  attention.sort((a, b) => rank(a) - rank(b));
  return { counts, cc, attention, fetchedAt };
}

const worse = (a: Tone, b: Tone): Tone => {
  const order: Tone[] = ["green", "unknown", "amber", "red"];
  return order.indexOf(b) > order.indexOf(a) ? b : a;
};

/** The overall verdict: the overseer's, raised by what this module sees for itself. */
export function ionVerdict(input: { overseer: RoutineLast | null; worker: RoutineLast | null; snapshot: OverseerSnapshot | null; work: WorkSummary | null; now: number }): { tone: Tone; headline: string; reasons: string[] } {
  const { overseer, worker, snapshot, work, now } = input;
  const reasons: string[] = [];
  let tone: Tone = snapshot?.status ?? "unknown";
  if (!overseer) { tone = worse(tone, "amber"); reasons.push("The overseer has not reported yet."); }
  else {
    if (overseer.status === "failed") { tone = "red"; reasons.push("The overseer's last run failed."); }
    if (overseer.at != null && now - overseer.at > OVERSEER_STALE_MS) { tone = "red"; reasons.push(`The overseer has been silent for ${Math.round((now - overseer.at) / 3600_000)} h.`); }
  }
  if (worker && worker.status === "failed") { tone = worse(tone, "amber"); reasons.push("The cc worker's last run failed."); }
  if (worker?.at != null && now - worker.at > WORKER_STALE_MS) { tone = worse(tone, "amber"); reasons.push("The cc worker has not run for over 5 h."); }
  if (work?.error) { tone = worse(tone, "amber"); reasons.push(`The work table could not be read: ${work.error}`); }
  const blocked = work?.counts.blocked ?? 0;
  if (blocked) { tone = worse(tone, "amber"); reasons.push(`${blocked} work item${blocked === 1 ? " is" : "s are"} blocked.`); }
  const failing = work?.attention.filter((i) => i.failures >= 2).length ?? 0;
  if (failing) { tone = worse(tone, "amber"); reasons.push(`${failing} item${failing === 1 ? " has" : "s have"} failed twice or more in a row.`); }
  const headline = reasons.length && tone === "red" ? reasons[0] : snapshot?.headline ?? reasons[0] ?? "No report yet.";
  return { tone, headline, reasons };
}

function readLast(dir: string): RoutineLast | null {
  const f = join(dir, "LAST.md");
  if (!existsSync(f)) return null;
  try { return parseRoutineLast(readFileSync(f, "utf8"), statSync(f).mtimeMs); } catch { return null; }
}

async function fetchWork(): Promise<WorkSummary> {
  const includes = encodeURIComponent(JSON.stringify([{ space: ION_SPACE, path: "ion/work", mode: "Children" }]));
  try {
    const res = await fetch(`${ION_SITE}/api/Query?includes=${includes}`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body: any = await res.json();
    return summarizeWork((body.json ?? body).results ?? []);
  } catch (err) {
    return { counts: {}, cc: {}, attention: [], fetchedAt: Date.now(), error: String(err instanceof Error ? err.message : err) };
  }
}

/** Builds the whole health view from a Deck checkout (or none) and an optional live work summary. */
export function buildIonHealth(fleetDir: string | null, work: WorkSummary | null, now = Date.now()): IonHealth {
  const routines = fleetDir ? join(fleetDir, "handoff", "routines") : null;
  const overseerDir = routines ? join(routines, "ion-overseer") : null;
  const overseer = overseerDir ? readLast(overseerDir) : null;
  const worker = routines ? readLast(join(routines, "ion-cc-worker")) : null;
  let snapshot: OverseerSnapshot | null = null;
  if (overseerDir && existsSync(join(overseerDir, "health.json"))) {
    try { snapshot = parseSnapshot(JSON.parse(readFileSync(join(overseerDir, "health.json"), "utf8"))); } catch { snapshot = null; }
  }
  const generated = snapshot ? Date.parse(snapshot.generatedAt) : NaN;
  const verdict = ionVerdict({ overseer, worker, snapshot, work, now });
  const today = new Date(now).toISOString().slice(0, 10);
  return {
    at: now,
    ...verdict,
    overseer: { last: overseer, snapshot, snapshotAgeMs: Number.isFinite(generated) ? now - generated : null },
    worker: { last: worker },
    work,
    links: { oversight: `${ION_SITE}/ion/oversight`, guide: `${ION_SITE}/ion/oversight/guide`, work: `${ION_SITE}/ion/work`, scheduler: `${ION_SITE}/ion/scheduler`, review: `${ION_SITE}/ion/oversight/reviews/${today}` },
  };
}

export function registerIonRoutes(app: Hono, fleetDir: () => string | null) {
  let cache: { at: number; value: Promise<WorkSummary> } | null = null;
  const work = (fresh: boolean): Promise<WorkSummary> | null => {
    if (process.env.CYBERDECK_ION_NET === "0") return null;
    if (cache && !fresh && Date.now() - cache.at < ION_CACHE_MS) return cache.value;
    cache = { at: Date.now(), value: fetchWork() };
    return cache.value;
  };
  app.get("/api/ion", async (c) => {
    const w = work(Boolean(c.req.query("fresh")));
    return c.json(buildIonHealth(fleetDir(), w ? await w : null));
  });
}
