// Ion health (GET /api/ion): LAST.md parsing, snapshot validation, work-table summary, the verdict
// rules, and the route over a real daemon with a fixture Deck checkout (no network).
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, writeFileSync, utimesSync } from "fs";
import { join } from "path";
import { startTestServer, testConfig, tmpHomeDir, type TestServer } from "./helpers";
import { parseRoutineLast, parseSnapshot, summarizeWork, ionVerdict, buildIonHealth, OVERSEER_STALE_MS, type RoutineLast, type WorkSummary } from "../src/daemon/api/ion";

const now = Date.UTC(2026, 11, 4, 12, 0, 0);
const ok = (at: number): RoutineLast => ({ status: "ok", at, host: "clipper", run: "r", summary: "" });
const row = (slug: string, m: Record<string, unknown>) => ({ id: { path: ["ion", "work", slug] }, metadata: m });

describe("ion health parts", () => {
  test("parseRoutineLast reads the runner's first line and prefers the file time", () => {
    const r = parseRoutineLast("ok 2026-12-04 11:58 on clipper — run ion-overseer-202612041051\n\nAll good.\n", now);
    expect(r).toEqual({ status: "ok", at: now, host: "clipper", run: "ion-overseer-202612041051", summary: "All good." });
    expect(parseRoutineLast("nonsense")).toBeNull();
  });

  test("parseSnapshot keeps valid fields and drops unsafe links", () => {
    const s = parseSnapshot({ generatedAt: "2026-12-04T11:00:00Z", status: "amber", headline: "h", areas: [{ name: "Dispatcher", status: "green", note: "n" }, { bad: 1 }], needsEric: [{ title: "#1", url: "javascript:x", what: "Review" }, { title: "#2", url: "https://github.com/x", what: "Review" }] });
    expect(s?.status).toBe("amber");
    expect(s?.areas).toHaveLength(1);
    expect(s?.needsEric[0].url).toBeUndefined();
    expect(s?.needsEric[1].url).toBe("https://github.com/x");
    expect(parseSnapshot({ headline: "no time" })).toBeNull();
    expect(parseSnapshot({ generatedAt: "x", headline: "h", status: "purple" })?.status).toBe("unknown");
  });

  test("summarizeWork counts states, cc's share, and lists blocked, failing and active cc items", () => {
    const w = summarizeWork([
      row("a", { State: "running", name: "A" }),
      row("b", { State: "blocked", name: "B" }),
      row("c", { State: "queued", Worker: "cc", name: "C" }),
      row("d", { State: "waiting", Failures: 2, name: "D" }),
      row("e", { State: "done", Worker: "cc", name: "E" }),
      row("f", { State: "waiting", Worker: "cc", name: "F" }),
    ], now);
    expect(w.counts).toEqual({ running: 1, blocked: 1, queued: 1, waiting: 2, done: 1 });
    expect(w.cc).toEqual({ queued: 1, done: 1, waiting: 1 });
    expect(w.attention.map((i) => i.slug)).toEqual(["b", "d", "c"]);
    expect(w.attention[0].url).toBe("https://seedteamtalks.hyper.media/ion/work/b");
  });

  test("the verdict follows the overseer but turns red when it is silent or failing", () => {
    const snapshot = parseSnapshot({ generatedAt: new Date(now).toISOString(), status: "green", headline: "Ion is healthy." });
    const work: WorkSummary = { counts: {}, cc: {}, attention: [], fetchedAt: now };
    expect(ionVerdict({ overseer: ok(now - 60_000), worker: ok(now), snapshot, work, now })).toEqual({ tone: "green", headline: "Ion is healthy.", reasons: [] });
    const silent = ionVerdict({ overseer: ok(now - OVERSEER_STALE_MS - 1), worker: null, snapshot, work, now });
    expect(silent.tone).toBe("red");
    expect(silent.headline).toMatch(/silent/);
    expect(ionVerdict({ overseer: { ...ok(now), status: "failed" }, worker: null, snapshot, work, now }).tone).toBe("red");
    const blocked = ionVerdict({ overseer: ok(now), worker: null, snapshot, work: { ...work, counts: { blocked: 2 } }, now });
    expect(blocked.tone).toBe("amber");
    expect(blocked.reasons).toContain("2 work items are blocked.");
    expect(ionVerdict({ overseer: null, worker: null, snapshot: null, work: null, now }).tone).toBe("amber");
  });

  test("buildIonHealth without a Deck still answers", () => {
    const h = buildIonHealth(null, null, now);
    expect(h.overseer.last).toBeNull();
    expect(h.links.review).toBe("https://seedteamtalks.hyper.media/ion/oversight/reviews/2026-12-04");
  });
});

describe("GET /api/ion", () => {
  const { dir, cleanup } = tmpHomeDir("ion");
  const deck = join(dir, "Deck");
  let srv: TestServer;
  beforeAll(async () => {
    process.env.CYBERDECK_ION_NET = "0";
    const od = join(deck, "handoff", "routines", "ion-overseer");
    mkdirSync(od, { recursive: true });
    mkdirSync(join(deck, "bin"), { recursive: true });
    writeFileSync(join(deck, "bin", "deck.ts"), "console.log('{}')\n");
    writeFileSync(join(od, "LAST.md"), "ok 2026-12-04 11:58 on clipper — run ion-overseer-1\n\nfine\n");
    writeFileSync(join(od, "health.json"), JSON.stringify({ generatedAt: new Date().toISOString(), status: "amber", headline: "Waiting on reviews.", areas: [], needsEric: [{ title: "#1541", url: "https://github.com/seed-hypermedia/seed/pull/1541", what: "Review" }] }));
    const t = Date.now() / 1000;
    utimesSync(join(od, "LAST.md"), t, t);
    srv = startTestServer(testConfig({ fleetDir: deck }));
  });
  afterAll(() => { srv?.stop(); cleanup(); delete process.env.CYBERDECK_ION_NET; });

  test("serves the overseer's verdict and what needs Eric", async () => {
    const res = await srv.api("/api/ion");
    expect(res.status).toBe(200);
    const h = await res.json();
    expect(h.tone).toBe("amber");
    expect(h.headline).toBe("Waiting on reviews.");
    expect(h.overseer.last.status).toBe("ok");
    expect(h.overseer.snapshot.needsEric[0].title).toBe("#1541");
    expect(h.work).toBeNull();
  });
});
