// Pure fleet-wide deploy sentence the voice agent reads when Eric asks "how's deploy?". The
// widget colours and the `deploy` MCP tool share the same classification; this tests the words.
import { describe, expect, test } from "bun:test";
import { deploySentence, fmtDuration, type DeployState, type FleetDeployRow } from "../src/shared/deploy";

const NOW = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

const state = (p: Partial<DeployState>): DeployState => ({
  commit: "abc1234", head: "abc1234", behind: 0, ahead: 0, updating: false, checkedAt: NOW, ...p,
});
const ok = (host: string, commit = "abc1234"): FleetDeployRow => ({ host, via: host === "yacht" ? "self" : "cyberdeck", deploy: state({ commit, head: commit }) });

describe("fmtDuration", () => {
  test("minutes, hours, days", () => {
    expect(fmtDuration(30 * 60_000)).toBe("30 minutes");
    expect(fmtDuration(2 * 3600_000)).toBe("2 hours");
    expect(fmtDuration(4 * DAY)).toBe("4 days");
  });
});

describe("deploySentence", () => {
  test("all up to date at one commit: names the commit", () => {
    const rows = [ok("yacht"), ok("clipper"), ok("enuc")];
    expect(deploySentence(rows, NOW)).toBe("All 3 machines up to date at abc1234.");
  });

  test("one diverged node names its stuck duration from lastAttempt", () => {
    // Yacht's state on 2026-11-26: 3 local nav-routine commits, 16 behind origin, auto-updater
    // has been refusing the ff-pull for 4 days.
    const diverged: FleetDeployRow = {
      host: "yacht", via: "self",
      deploy: state({ commit: "79034ca", head: "79034ca", behind: 16, ahead: 3,
        lastAttempt: { at: NOW - 4 * DAY, ok: false, detail: "git pull failed: fatal: Not possible to fast-forward, aborting." } }),
    };
    const rows = [diverged, ok("clipper", "fb2afec"), ok("enuc", "fb2afec"), ok("iris", "fb2afec")];
    const s = deploySentence(rows, NOW);
    expect(s).toContain("yacht diverged (3 ahead, 16 behind, stuck 4 days)");
    expect(s).toContain("3 others up to date");
  });

  test("diverged without a lastAttempt: just the counts", () => {
    const rows: FleetDeployRow[] = [{
      host: "yacht", via: "self",
      deploy: state({ commit: "79034ca", behind: 16, ahead: 3 }),
    }];
    expect(deploySentence(rows, NOW)).toBe("yacht diverged (3 ahead, 16 behind).");
  });

  test("ahead-only reads as local commits not on origin", () => {
    const rows: FleetDeployRow[] = [
      ok("clipper"),
      { host: "yacht", via: "self", deploy: state({ ahead: 2 }) },
    ];
    const s = deploySentence(rows, NOW);
    expect(s).toContain("yacht has 2 commits not on origin");
    expect(s).toContain("1 other up to date");
  });

  test("behind origin names every node and its drift", () => {
    const rows: FleetDeployRow[] = [
      ok("yacht"),
      { host: "clipper", via: "cyberdeck", deploy: state({ behind: 2 }) },
      { host: "enuc", via: "cyberdeck", deploy: state({ behind: 1 }) },
    ];
    expect(deploySentence(rows, NOW)).toBe("clipper (2 behind), enuc (1 behind) behind origin; 1 other up to date.");
  });

  test("a behind node whose auto-update failed today says so; an old failure does not", () => {
    const failed = (at: number) => ({ at, ok: false, detail: "git pull failed: local changes would be overwritten" });
    const rows: FleetDeployRow[] = [
      ok("yacht"),
      { host: "clipper", via: "cyberdeck", deploy: state({ behind: 13, lastAttempt: failed(NOW - 30 * 60_000) }) },
      { host: "enuc", via: "cyberdeck", deploy: state({ behind: 13, lastAttempt: failed(NOW - 3 * DAY) }) },
    ];
    expect(deploySentence(rows, NOW)).toBe("clipper (13 behind, auto-update failing), enuc (13 behind) behind origin; 1 other up to date.");
  });

  test("restart pending: 'ready to deploy on restart'", () => {
    const rows: FleetDeployRow[] = [{
      host: "clipper", via: "cyberdeck",
      deploy: state({ commit: "abc", head: "def" }),
    }];
    expect(deploySentence(rows, NOW)).toBe("clipper ready to deploy on restart.");
  });

  test("updating: called out so the answer is not stale", () => {
    const rows: FleetDeployRow[] = [
      ok("yacht"),
      { host: "clipper", via: "cyberdeck", deploy: state({ updating: true, behind: 3 }) },
    ];
    expect(deploySentence(rows, NOW)).toContain("clipper updating");
  });

  test("unreachable peer stays in the sentence", () => {
    const rows: FleetDeployRow[] = [
      ok("yacht"),
      { host: "clipper", via: "cyberdeck", error: "HTTP 502" },
    ];
    const s = deploySentence(rows, NOW);
    expect(s).toContain("1 node unreachable (clipper)");
    expect(s).toContain("1 other up to date");
  });

  test("deploy.error (git fetch failed) counts as unreachable, not up-to-date", () => {
    const rows: FleetDeployRow[] = [
      ok("yacht"),
      { host: "clipper", via: "cyberdeck", deploy: state({ error: "fetch failed: offline" }) },
    ];
    expect(deploySentence(rows, NOW)).toContain("1 node unreachable (clipper)");
  });

  test("mixed commits when ok: no commit suffix", () => {
    const rows = [ok("yacht", "aaa"), ok("clipper", "bbb")];
    expect(deploySentence(rows, NOW)).toBe("All 2 machines up to date.");
  });
});
