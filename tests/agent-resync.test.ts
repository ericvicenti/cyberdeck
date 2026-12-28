import { describe, expect, test } from "bun:test";
import { keepAgentsCurrent, syncAgentsOnce } from "../src/daemon/api/voice";

const agent = (role: string, definition: string[], written = 0) => ({ agentId: `${role}-id`, name: role, role, created: false, definition, memory: { written, deleted: 0, unchanged: 3, files: 3 } });

function fakeBridge(over: Partial<{ refresh: any; ready: boolean; sync: () => Promise<any> }> = {}) {
  const calls = { refresh: 0, sync: 0 };
  return {
    calls,
    bridge: {
      refreshMcp: async () => { calls.refresh++; if (over.refresh instanceof Error) throw over.refresh; return over.refresh ?? "unchanged"; },
      queryReady: async () => over.ready ?? true,
      syncHarness: async () => { calls.sync++; return over.sync ? over.sync() : { agents: [agent("harness", []), agent("voice", [])], warnings: [] }; },
    } as any,
  };
}

describe("agents kept current", () => {
  test("an unchanged pass logs nothing", async () => {
    const { bridge, calls } = fakeBridge();
    expect(await syncAgentsOnce(bridge, () => {})).toEqual([]);
    expect(calls).toEqual({ refresh: 1, sync: 1 });
  });

  test("a changed prompt and a new tool list are logged", async () => {
    const { bridge } = fakeBridge({ refresh: "refreshed", sync: async () => ({ agents: [agent("voice", ["systemPrompt"], 1)], warnings: [] }) });
    const lines = await syncAgentsOnce(bridge, () => {});
    expect(lines[0]).toContain("re-registered");
    expect(lines[1]).toBe("seed: harness sync voice voice-id: systemPrompt; memory 1 written, 0 deleted");
  });

  test("a failed MCP refresh still syncs the agents; a failed sync never throws", async () => {
    const { bridge, calls } = fakeBridge({ refresh: new Error("down"), sync: async () => { throw new Error("agents server unreachable"); } });
    const lines = await syncAgentsOnce(bridge, () => {});
    expect(calls.sync).toBe(1);
    expect(lines).toEqual(["seed: MCP refresh failed: down", "seed: harness sync failed: agents server unreachable"]);
  });

  test("no harness configured: no sync", async () => {
    const { bridge, calls } = fakeBridge({ ready: false });
    await syncAgentsOnce(bridge, () => {});
    expect(calls.sync).toBe(0);
  });

  test("runs at boot and then on every interval until stopped", async () => {
    const { bridge, calls } = fakeBridge();
    const stop = keepAgentsCurrent(bridge, { firstMs: 5, everyMs: 20 });
    await Bun.sleep(80);
    stop();
    const seen = calls.sync;
    expect(seen).toBeGreaterThanOrEqual(3);
    await Bun.sleep(50);
    expect(calls.sync).toBe(seen);
  });
});
