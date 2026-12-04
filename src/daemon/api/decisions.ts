// Eric's decision queue: GET /api/decisions, POST /api/decisions, POST /api/decisions/:id/respond.
//
// Items come from three places:
//   1. Deck `decisions/open/*.json`, filed by any agent with `deck decide add` (format: Deck bin/decide.ts);
//   2. the Ion overseer's "needs Eric" list in `handoff/routines/ion-overseer/health.json`;
//   3. open pull requests waiting for Eric's review, or opened by his agents (`gh search prs`).
// Answering an item records it in `decisions/done/<id>.json` (so derived items stay hidden too) and,
// unless Eric only marks it done, starts a new cc session on this node or a new Ion session on the
// agents server with his reply and the item's context. The Deck checkout syncs both ways with `deck sync`.
import type { Hono } from "hono";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";
import type { SessionManager } from "../sessions";
import { launchCmd, shq } from "../../shared/harness";
import { parseSnapshot } from "./ion";

export type DecisionKind = "decision" | "review" | "question";
export type Target = "cc" | "ion";
export type DecisionItem = {
  id: string;
  title: string;
  detail?: string;
  kind: DecisionKind;
  from?: string;
  created: string;
  project?: string;
  host?: string;
  cwd?: string;
  links?: { label: string; url: string }[];
  suggested?: Target;
  source: "deck" | "ion" | "pr";
};
export type Resolution = {
  resolved: string;
  resolution: Target | "done";
  response?: string;
  session?: { kind: Target; id: string; host?: string; url?: string };
};
export type PullRequest = { number: number; title: string; url: string; repository: { nameWithOwner: string }; author?: { login: string }; updatedAt?: string; reason: "review" | "agent" };

const KINDS: DecisionKind[] = ["decision", "review", "question"];
const ID = /^[\w.-]{1,80}$/;
export const ION_AGENT = "hm://z6MkuBbsB1HbSNXLvJCRCrPhimY6g7tzhr4qvcYKPuSZzhno/ion";
export const ION_SESSION_URL = (id: string) => `https://agentic.seed.hyper.media/agents/0d941d24-aca1-4eb9-990c-0a41097e9667/sessions/${encodeURIComponent(id)}`;
const PR_CACHE_MS = 120_000;
/** Review requests nobody touched for this long are abandoned, not decisions (some date from 2017). */
export const PR_STALE_MS = 60 * 86400_000;

const dirs = (fleetDir: string) => ({ open: join(fleetDir, "decisions", "open"), done: join(fleetDir, "decisions", "done") });
const shortHash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 10);

/** Same rules as Deck bin/decide.ts: malformed files are skipped, not shown wrong. */
export function parseDecision(json: unknown, source: DecisionItem["source"] = "deck"): DecisionItem | null {
  if (!json || typeof json !== "object") return null;
  const j = json as Record<string, unknown>;
  if (typeof j.id !== "string" || !ID.test(j.id) || typeof j.title !== "string" || !j.title.trim()) return null;
  const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.slice(0, n) : undefined);
  const links = Array.isArray(j.links)
    ? j.links.filter((l: any) => l && typeof l.url === "string" && /^https?:\/\//.test(l.url)).slice(0, 10).map((l: any) => ({ label: String(l.label ?? l.url).slice(0, 120), url: String(l.url) }))
    : [];
  return {
    id: j.id,
    title: j.title.slice(0, 200),
    detail: str(j.detail, 4000),
    kind: KINDS.includes(j.kind as DecisionKind) ? (j.kind as DecisionKind) : "decision",
    from: str(j.from, 80),
    created: typeof j.created === "string" ? j.created : new Date(0).toISOString(),
    project: str(j.project, 80),
    host: str(j.host, 40),
    cwd: str(j.cwd, 400),
    links: links.length ? links : undefined,
    suggested: j.suggested === "ion" ? "ion" : j.suggested === "cc" ? "cc" : undefined,
    source,
  };
}

function readDir(dir: string): DecisionItem[] {
  if (!existsSync(dir)) return [];
  const out: DecisionItem[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try { const d = parseDecision(JSON.parse(readFileSync(join(dir, f), "utf8"))); if (d) out.push(d); } catch {}
  }
  return out;
}

export function doneIds(fleetDir: string): Set<string> {
  const { done } = dirs(fleetDir);
  return existsSync(done) ? new Set(readdirSync(done).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))) : new Set();
}

/** The overseer's "needs Eric" entries as queue items; Ion acts on the answer by default. */
export function ionItems(snapshotJson: unknown, now = Date.now()): DecisionItem[] {
  const snap = parseSnapshot(snapshotJson);
  if (!snap) return [];
  const at = Date.parse(snap.generatedAt) || now;
  return snap.needsEric.map((n) => ({
    id: `ion-${shortHash(n.title + "\n" + (n.url ?? ""))}`,
    title: n.title,
    detail: n.what || undefined,
    kind: "decision" as const,
    from: "Ion overseer",
    created: new Date(at - (n.waitingHours ?? 0) * 3600_000).toISOString(),
    project: "seed-hypermedia",
    links: n.url ? [{ label: n.url, url: n.url }] : undefined,
    suggested: "ion" as const,
    source: "ion" as const,
  }));
}

/** Open PRs waiting for Eric's review, or opened by his agents, as review items for cc. */
export function prItems(prs: PullRequest[], now = Date.now()): DecisionItem[] {
  const seen = new Set<string>();
  const out: DecisionItem[] = [];
  for (const p of prs) {
    if (!p?.url || !/^https:\/\/github\.com\//.test(p.url)) continue;
    const updated = Date.parse(p.updatedAt ?? "");
    if (Number.isFinite(updated) && now - updated > PR_STALE_MS) continue;
    const id = `pr-${shortHash(p.url)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const repo = p.repository?.nameWithOwner ?? "";
    out.push({
      id,
      title: `${repo}#${p.number}: ${p.title}`.slice(0, 200),
      detail: p.reason === "review" ? `Review requested from you${p.author?.login ? ` by ${p.author.login}` : ""}.` : `Opened by ${p.author?.login ?? "an agent"}; waiting for your review or merge.`,
      kind: "review",
      from: p.author?.login,
      created: p.updatedAt ?? new Date(0).toISOString(),
      links: [{ label: `${repo}#${p.number}`, url: p.url }],
      suggested: "cc",
      source: "pr",
    });
  }
  return out;
}

/** Everything still waiting, oldest first; anything with a done record is gone. */
export function buildQueue(fleetDir: string, extra: { ion?: unknown; prs?: PullRequest[]; now?: number } = {}): DecisionItem[] {
  const done = doneIds(fleetDir);
  const items = [...readDir(dirs(fleetDir).open), ...ionItems(extra.ion, extra.now), ...prItems(extra.prs ?? [], extra.now)];
  const byId = new Map<string, DecisionItem>();
  for (const i of items) if (!done.has(i.id) && !byId.has(i.id)) byId.set(i.id, i);
  return [...byId.values()].sort((a, b) => a.created.localeCompare(b.created));
}

export function addDecision(fleetDir: string, input: Partial<DecisionItem> & { title: string }): DecisionItem {
  const now = new Date();
  const id = `${now.toISOString().slice(0, 10).replace(/-/g, "")}-${createHash("sha1").update(input.title + now.getTime() + Math.random()).digest("hex").slice(0, 6)}`;
  const d = parseDecision({ ...input, id, created: now.toISOString() });
  if (!d) throw new Error("a decision needs a title");
  const { open } = dirs(fleetDir);
  mkdirSync(open, { recursive: true });
  const { source: _source, ...file } = d;
  writeFileSync(join(open, `${id}.json`), JSON.stringify(file, null, 2) + "\n");
  return d;
}

export function recordResolution(fleetDir: string, item: DecisionItem, res: Resolution) {
  const { open, done } = dirs(fleetDir);
  mkdirSync(done, { recursive: true });
  writeFileSync(join(done, `${item.id}.json`), JSON.stringify({ ...item, ...res }, null, 2) + "\n");
  const openFile = join(open, `${item.id}.json`);
  if (existsSync(openFile)) unlinkSync(openFile);
}

function context(item: DecisionItem): string {
  const lines = [`Item: ${item.title}`, `Kind: ${item.kind}${item.from ? `; filed by ${item.from}` : ""}${item.host ? ` on ${item.host}` : ""}${item.project ? `; project ${item.project}` : ""}`];
  if (item.cwd) lines.push(`Working directory when filed: ${item.cwd}${item.host ? ` (on ${item.host})` : ""}`);
  if (item.detail) lines.push("", "Details:", item.detail);
  if (item.links?.length) lines.push("", "Links:", ...item.links.map((l) => `- ${l.url}`));
  return lines.join("\n");
}

export function ccPrompt(item: DecisionItem, response: string): string {
  return `Eric answered an item in his Cyberdeck decision queue. Act on his answer and carry it through.

${context(item)}

Eric's answer:
${response}

Read ~/Code/Deck/AGENTS.md and run \`deck context\` first. If you need Eric again, file it with \`deck decide add\` (Cyberdeck → Decisions) rather than burying it in a handoff.`;
}

export function ionMessage(item: DecisionItem, response: string): string {
  return `Eric (from his Cyberdeck decision queue): ${response}

He is answering this:
${context(item)}`;
}

/** First existing directory: the item's cwd on this node, else the Deck checkout. */
function ccCwd(item: DecisionItem, fleetDir: string): string {
  const cwd = item.cwd?.startsWith("~/") ? join(homedir(), item.cwd.slice(2)) : item.cwd;
  return cwd && existsSync(cwd) ? cwd : fleetDir;
}

type Run = { code: number; out: string; err: string };
async function run(argv: string[], env: Record<string, string | undefined> = {}, timeoutMs = 60_000): Promise<Run> {
  const p = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } as any });
  const timer = setTimeout(() => p.kill(), timeoutMs);
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  return { code, out, err };
}

const firstExisting = (...paths: string[]) => paths.find((p) => existsSync(p));
const bunBin = () => process.execPath || firstExisting(join(homedir(), ".bun/bin/bun")) || "bun";
const deckBin = (fleetDir: string) => process.env.CYBERDECK_DECK_BIN || firstExisting(join(homedir(), ".local/bin/deck"), join(fleetDir, "bin/deck")) || "deck";
const ghBin = () => process.env.CYBERDECK_GH_BIN || firstExisting("/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh") || "gh";

/** Starts an Ion session with Deck's `ion-coach.ts new`, signed as Eric's agent-ops account. Returns its id. */
export async function startIonSession(fleetDir: string, title: string, message: string): Promise<string> {
  const override = process.env.CYBERDECK_ION_NEW; // tests: a script that takes title and message, prints an id
  let r: Run;
  if (override) r = await run([bunBin(), override, title, message]);
  else {
    const key = await run([deckBin(fleetDir), "secret", "get", "SEED_KEY_ERIC_AGENTS"], {}, 30_000);
    if (key.code !== 0 || !key.out.trim()) throw new Error("This machine cannot read Eric's agent-ops key (deck secret get SEED_KEY_ERIC_AGENTS); answer from Clipper or a laptop.");
    r = await run([bunBin(), join(fleetDir, "bin/ion-coach.ts"), "new", title, message], {
      SEED_CLI_KEYFILE: key.out.trim(),
      SEED_REPO: firstExisting(join(homedir(), "Code/Seed-worktrees/ion-ops"), join(homedir(), "Code/Seed")),
      CYBERDECK_DIR: resolve(import.meta.dir, "../../.."),
    }, 90_000);
  }
  const id = r.out.trim().split(/\s+/)[0] ?? "";
  if (r.code !== 0 || !/^[\w-]{8,}$/.test(id)) throw new Error(`Could not start an Ion session: ${(r.err || r.out).trim().split("\n").pop() || `exit ${r.code}`}`);
  return id;
}

/** Pushes the Deck checkout in the background so other machines see the change; a busy sync is fine. */
function syncDeck(fleetDir: string) {
  if (process.env.CYBERDECK_DECISIONS_SYNC === "0") return;
  try { Bun.spawn([deckBin(fleetDir), "sync"], { stdout: "ignore", stderr: "ignore", cwd: fleetDir }).unref(); } catch {}
}

let prCache: { at: number; prs: PullRequest[]; error?: string } | null = null;
async function fetchPrs(): Promise<{ prs: PullRequest[]; error?: string }> {
  if (process.env.CYBERDECK_DECISIONS_GH === "0") return { prs: [] };
  if (prCache && Date.now() - prCache.at < PR_CACHE_MS) return prCache;
  const fields = "number,title,url,repository,author,updatedAt";
  const queries: [PullRequest["reason"], string[]][] = [
    ["review", ["search", "prs", "--review-requested=@me", "--state=open", "--json", fields, "--limit", "30"]],
    ["agent", ["search", "prs", "--author=app/ericvicenti-agent", "--state=open", "--json", fields, "--limit", "30"]],
  ];
  const prs: PullRequest[] = [];
  let error: string | undefined;
  for (const [reason, args] of queries) {
    try {
      const r = await run([ghBin(), ...args], {}, 30_000);
      if (r.code !== 0) { error = (r.err || r.out).trim().split("\n")[0]?.slice(0, 200); continue; }
      for (const p of JSON.parse(r.out) as any[]) prs.push({ ...p, reason });
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  prCache = { at: Date.now(), prs, error };
  return prCache;
}

function readIonSnapshot(fleetDir: string): unknown {
  const f = join(fleetDir, "handoff/routines/ion-overseer/health.json");
  try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null; } catch { return null; }
}

export function registerDecisionRoutes(app: Hono, deckDir: () => string | null, sessions: SessionManager) {
  const need = (c: any) => c.json({ error: "No Deck checkout on this machine" }, 503);

  app.get("/api/decisions", async (c) => {
    const fleetDir = deckDir();
    if (!fleetDir) return need(c);
    const { prs, error } = await fetchPrs();
    const items = buildQueue(fleetDir, { ion: readIonSnapshot(fleetDir), prs });
    return c.json({ items, errors: error ? { prs: error } : {} });
  });

  app.post("/api/decisions", async (c) => {
    const fleetDir = deckDir();
    if (!fleetDir) return need(c);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof b.title !== "string" || !b.title.trim()) return c.json({ error: "title required" }, 400);
    const item = addDecision(fleetDir, { title: b.title, detail: typeof b.detail === "string" ? b.detail : undefined, kind: (b.kind as DecisionKind) ?? "decision", from: "Eric" });
    syncDeck(fleetDir);
    return c.json(item, 201);
  });

  app.post("/api/decisions/:id/respond", async (c) => {
    const fleetDir = deckDir();
    if (!fleetDir) return need(c);
    const id = c.req.param("id");
    if (!ID.test(id)) return c.json({ error: "bad id" }, 400);
    const b = (await c.req.json().catch(() => ({}))) as { to?: unknown; response?: unknown };
    const to = b.to === "cc" || b.to === "ion" || b.to === "done" ? b.to : null;
    const response = typeof b.response === "string" ? b.response.trim().slice(0, 8000) : "";
    if (!to) return c.json({ error: "to must be cc, ion or done" }, 400);
    if (to !== "done" && !response) return c.json({ error: "Write what you want done first" }, 400);
    const { prs } = await fetchPrs();
    const item = buildQueue(fleetDir, { ion: readIonSnapshot(fleetDir), prs }).find((i) => i.id === id);
    if (!item) return c.json({ error: "This item is no longer in the queue" }, 404);

    const res: Resolution = { resolved: new Date().toISOString(), resolution: to, response: response || undefined };
    try {
      if (to === "cc") {
        const prompt = ccPrompt(item, response);
        // Tests swap the CLI for a harmless command in a plain PTY (CYBERDECK_DECISIONS_CC_CMD).
        const stub = process.env.CYBERDECK_DECISIONS_CC_CMD;
        const s = await sessions.create({ tool: "cc", cmd: stub ? `${stub} ${shq(prompt)}` : launchCmd("cc", prompt), prompt, cwd: ccCwd(item, fleetDir), title: `Eric: ${item.title}`.slice(0, 120), runner: stub ? "pty" : "tmux" });
        res.session = { kind: "cc", id: s.id, url: `#/term?session=${encodeURIComponent(s.id)}` };
      } else if (to === "ion") {
        const sid = await startIonSession(fleetDir, `Eric: ${item.title}`.slice(0, 120), ionMessage(item, response));
        res.session = { kind: "ion", id: sid, url: ION_SESSION_URL(sid) };
      }
    } catch (e) {
      // Nothing was recorded: the item stays in the queue so Eric can retry or pick another target.
      return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
    }
    recordResolution(fleetDir, item, res);
    syncDeck(fleetDir);
    return c.json({ ok: true, item, ...res });
  });
}
