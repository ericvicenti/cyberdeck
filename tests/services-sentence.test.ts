import { describe, expect, test } from "bun:test";
import { summarizeServices, type ProbeRow } from "../src/shared/servicesay";

const row = (host: string, service: string, ok: boolean | null, state = ok === null ? "unknown" : ok ? "running" : "stopped"): ProbeRow => ({ host, service, ok, state });

describe("summarizeServices", () => {
  test("all up says so", () => {
    expect(summarizeServices([row("a", "x", true), row("b", "y", true)]).sentence).toBe("all 2 services up.");
  });

  test("an unreachable host is one fact, not N unknown services", () => {
    const rows = [
      row("clipper", "web", true),
      ...["t3", "cyberdeck", "probe", "coach"].map((s) => row("starlight", s, null, "unreachable")),
      row("agentic", "agents-dev", null),
    ];
    const s = summarizeServices(rows);
    expect(s.sentence).toBe("1 of 6 services up, none down; starlight (4 services) did not answer; state unknown for agents-dev on agentic.");
    expect(s.unreachable).toEqual([{ host: "starlight", services: 4 }]);
    expect(s.unknown).toEqual(["agents-dev on agentic"]);
  });

  test("down services are named; a service probed twice counts once and up wins", () => {
    const rows = [row("other", "web-api", false), row("other", "db", true), row("other", "db", null), row("here", "cyberdeck", true)];
    const s = summarizeServices(rows);
    expect(s.total).toBe(3);
    expect(s.sentence).toBe("2 of 3 services up, 1 down: web-api on other.");
  });

  test("a host with one reachable answer is not called unreachable", () => {
    const s = summarizeServices([row("iris", "a", null, "unreachable"), row("iris", "b", true)]);
    expect(s.unreachable).toEqual([]);
    expect(s.unknown).toEqual(["a on iris"]);
  });

  test("empty manifest", () => {
    expect(summarizeServices([]).sentence).toBe("no services in the manifest.");
  });
});
