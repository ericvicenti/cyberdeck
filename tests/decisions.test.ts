// Eric's decision queue (GET/POST /api/decisions, POST /api/decisions/:id/respond): the queue built
// from Deck files, the Ion overseer and pull requests, and answering an item over a real daemon with a
// fixture Deck checkout. cc and Ion are stubbed: no Claude CLI, agents server or GitHub is reached.
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { join } from "path";
import { startTestServer, testConfig, tmpHomeDir, type TestServer } from "./helpers";
import { buildQueue, ionItems, prItems, parseDecision, ccPrompt, ionMessage, type PullRequest } from "../src/daemon/api/decisions";

const snapshot = (needsEric: unknown[]) => ({ generatedAt: "2026-12-04T10:00:00Z", status: "amber", headline: "h", areas: [], needsEric });
const pr = (n: number, reason: PullRequest["reason"] = "review"): PullRequest => ({ number: n, title: `PR ${n}`, url: `https://github.com/seed-hypermedia/seed/pull/${n}`, repository: { nameWithOwner: "seed-hypermedia/seed" }, author: { login: "ion-lion" }, updatedAt: "2026-12-03T00:00:00Z", reason });

describe("decision queue parts", () => {
  test("parseDecision keeps valid items, defaults the kind and drops unsafe links", () => {
    const d = parseDecision({ id: "20261204-abc", title: "Merge?", kind: "weird", links: [{ url: "javascript:x" }, { url: "https://x.test/1", label: "one" }], suggested: "ion" });
    expect(d?.kind).toBe("decision");
    expect(d?.links).toEqual([{ label: "one", url: "https://x.test/1" }]);
    expect(d?.suggested).toBe("ion");
    expect(parseDecision({ id: "../evil", title: "x" })).toBeNull();
    expect(parseDecision({ id: "ok", title: "  " })).toBeNull();
  });

  test("Ion's needs-Eric entries become stable items that Ion handles by default", () => {
    const [a] = ionItems(snapshot([{ title: "#1541", url: "https://github.com/seed-hypermedia/seed/pull/1541", what: "Review", waitingHours: 5 }]));
    const [b] = ionItems(snapshot([{ title: "#1541", url: "https://github.com/seed-hypermedia/seed/pull/1541", what: "Changed text" }]));
    expect(a.id).toBe(b.id);
    expect(a.id).toMatch(/^ion-[0-9a-f]{10}$/);
    expect(a.suggested).toBe("ion");
    expect(a.created).toBe("2026-12-04T05:00:00.000Z");
    expect(ionItems(null)).toEqual([]);
  });

  test("pull requests are deduplicated across both searches and go to cc", () => {
    const items = prItems([pr(1), pr(1, "agent"), pr(2, "agent"), { ...pr(3), url: "https://evil.test/3" }], Date.parse("2026-12-04T00:00:00Z"));
    expect(items.map((i) => i.title)).toEqual(["seed-hypermedia/seed#1: PR 1", "seed-hypermedia/seed#2: PR 2"]);
    expect(items.every((i) => i.kind === "review" && i.suggested === "cc")).toBe(true);
  });

  test("pull requests untouched for 60 days are left out", () => {
    const now = Date.parse("2026-12-04T00:00:00Z");
    const items = prItems([{ ...pr(4), updatedAt: "2017-05-01T00:00:00Z" }, { ...pr(5), updatedAt: "2026-11-20T00:00:00Z" }], now);
    expect(items.map((i) => i.title)).toEqual(["seed-hypermedia/seed#5: PR 5"]);
  });

  test("the queue merges sources oldest first and hides everything with a done record", () => {
    const { dir, cleanup } = tmpHomeDir("decisions-unit");
    try {
      mkdirSync(join(dir, "decisions", "open"), { recursive: true });
      mkdirSync(join(dir, "decisions", "done"), { recursive: true });
      writeFileSync(join(dir, "decisions", "open", "a.json"), JSON.stringify({ id: "a", title: "Filed", created: "2026-12-04T12:00:00Z" }));
      writeFileSync(join(dir, "decisions", "open", "bad.json"), "{nope");
      const prs = [pr(7)];
      const now = Date.parse("2026-12-04T13:00:00Z");
      const before = buildQueue(dir, { prs, now, ion: snapshot([{ title: "Ion asks" }]) });
      expect(before.map((i) => i.source)).toEqual(["pr", "ion", "deck"]);
      writeFileSync(join(dir, "decisions", "done", `${before[0].id}.json`), "{}");
      expect(buildQueue(dir, { prs, now, ion: snapshot([{ title: "Ion asks" }]) }).map((i) => i.source)).toEqual(["ion", "deck"]);
    } finally { cleanup(); }
  });

  test("prompts carry Eric's answer and the item's context", () => {
    const item = parseDecision({ id: "x", title: "Ship 0.5?", detail: "Build ready", links: [{ url: "https://x.test" }], from: "cc@yacht", host: "yacht", cwd: "~/Code/Probe" })!;
    const p = ccPrompt(item, "Yes, ship it");
    expect(p).toContain("Eric's answer:\nYes, ship it");
    expect(p).toContain("Item: Ship 0.5?");
    expect(p).toContain("- https://x.test");
    expect(p).toContain("deck decide add");
    expect(ionMessage(item, "Yes").startsWith("Eric (from his Cyberdeck decision queue): Yes")).toBe(true);
  });
});

describe("decision queue routes", () => {
  const { dir, cleanup } = tmpHomeDir("decisions");
  const deck = join(dir, "Deck");
  const ionLog = join(dir, "ion-calls.jsonl");
  let srv: TestServer;
  const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  beforeAll(async () => {
    process.env.CYBERDECK_ION_NET = "0";
    process.env.CYBERDECK_DECISIONS_GH = "0";
    process.env.CYBERDECK_DECISIONS_SYNC = "0";
    process.env.CYBERDECK_DECISIONS_CC_CMD = "true";
    const stub = join(dir, "ion-new.ts");
    writeFileSync(stub, `import { appendFileSync } from "fs";\nconst [title, message] = process.argv.slice(2);\nif (message.includes("FAIL")) { console.error("agents server unreachable"); process.exit(1); }\nappendFileSync(${JSON.stringify(ionLog)}, JSON.stringify({ title, message }) + "\\n");\nconsole.log("11111111-2222-3333-4444-555555555555 sent");\n`);
    process.env.CYBERDECK_ION_NEW = stub;
    const od = join(deck, "handoff", "routines", "ion-overseer");
    mkdirSync(od, { recursive: true });
    mkdirSync(join(deck, "bin"), { recursive: true });
    writeFileSync(join(deck, "bin", "deck.ts"), "console.log('{}')\n");
    writeFileSync(join(od, "health.json"), JSON.stringify(snapshot([{ title: "#1541 needs a decision", url: "https://github.com/seed-hypermedia/seed/pull/1541", what: "Merge or close" }])));
    srv = startTestServer(testConfig({ fleetDir: deck }));
  });
  afterAll(() => {
    srv?.stop(); cleanup();
    for (const k of ["CYBERDECK_ION_NET", "CYBERDECK_DECISIONS_GH", "CYBERDECK_DECISIONS_SYNC", "CYBERDECK_DECISIONS_CC_CMD", "CYBERDECK_ION_NEW"]) delete process.env[k];
  });

  const list = async () => (await (await srv.api("/api/decisions")).json()).items as any[];

  test("lists Ion's item and items Eric adds", async () => {
    const add = await srv.api("/api/decisions", json({ title: "Rename the app?", detail: "Seed vs Seed Exact" }));
    expect(add.status).toBe(201);
    const items = await list();
    expect(items.map((i) => i.title)).toEqual(["#1541 needs a decision", "Rename the app?"]);
    expect(readdirSync(join(deck, "decisions", "open"))).toHaveLength(1);
  });

  test("an answer is required to start a session, and the target must be known", async () => {
    const [ion] = await list();
    expect((await srv.api(`/api/decisions/${ion.id}/respond`, json({ to: "cc", response: " " }))).status).toBe(400);
    expect((await srv.api(`/api/decisions/${ion.id}/respond`, json({ to: "cx", response: "x" }))).status).toBe(400);
    expect((await srv.api(`/api/decisions/nope/respond`, json({ to: "done" }))).status).toBe(404);
  });

  test("a failed Ion start keeps the item in the queue", async () => {
    const [ion] = await list();
    const res = await srv.api(`/api/decisions/${ion.id}/respond`, json({ to: "ion", response: "FAIL please" }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("agents server unreachable");
    expect((await list()).some((i) => i.id === ion.id)).toBe(true);
  });

  test("sending to Ion starts a session with Eric's answer and takes the item off the list", async () => {
    const [ion] = await list();
    const res = await srv.api(`/api/decisions/${ion.id}/respond`, json({ to: "ion", response: "Close it, the fix landed elsewhere" }));
    expect(res.status).toBe(200);
    const r = await res.json();
    expect(r.session).toEqual({ kind: "ion", id: "11111111-2222-3333-4444-555555555555", url: expect.stringContaining("/sessions/11111111-2222-3333-4444-555555555555") });
    const call = JSON.parse(readFileSync(ionLog, "utf8").trim().split("\n").at(-1)!);
    expect(call.title).toBe("Eric: #1541 needs a decision");
    expect(call.message).toContain("Close it, the fix landed elsewhere");
    expect(call.message).toContain("https://github.com/seed-hypermedia/seed/pull/1541");
    expect((await list()).some((i) => i.id === ion.id)).toBe(false);
    const done = JSON.parse(readFileSync(join(deck, "decisions", "done", `${ion.id}.json`), "utf8"));
    expect(done.resolution).toBe("ion");
    expect(done.response).toBe("Close it, the fix landed elsewhere");
  });

  test("sending to cc starts a local session with the prompt and records it", async () => {
    const [item] = await list();
    const res = await srv.api(`/api/decisions/${item.id}/respond`, json({ to: "cc", response: "Call it Seed everywhere" }));
    expect(res.status).toBe(200);
    const r = await res.json();
    expect(r.session.kind).toBe("cc");
    const s = await (await srv.api(`/api/sessions/${r.session.id}`)).json();
    expect(s.tool).toBe("cc");
    expect(s.prompt).toContain("Call it Seed everywhere");
    expect(s.title).toBe("Eric: Rename the app?");
    expect(existsSync(join(deck, "decisions", "open", `${item.id}.json`))).toBe(false);
    expect((await list())).toHaveLength(0);
    await srv.api(`/api/sessions/${r.session.id}/stop`, { method: "POST" });
  });

  test("Done takes an item off without a session", async () => {
    await srv.api("/api/decisions", json({ title: "Not now" }));
    const [item] = await list();
    const r = await (await srv.api(`/api/decisions/${item.id}/respond`, json({ to: "done" }))).json();
    expect(r.ok).toBe(true);
    expect(r.session).toBeUndefined();
    expect(await list()).toHaveLength(0);
  });
});
