// Host liveness: the manifest's tailnet view, corrected by paired nodes that answer (src/shared/liveness.ts).
import { describe, expect, test } from "bun:test";
import { hostsSentence, withPeerLiveness } from "../src/shared/liveness";

describe("withPeerLiveness", () => {
  const hosts = [{ name: "yacht", online: false }, { name: "botical", online: null }, { name: "clipper", online: true }, { name: "agentic", online: null }];

  test("an answering peer makes an offline or unknown host online, reached by Cyberdeck", () => {
    const out = withPeerLiveness(hosts, [{ name: "Yacht", online: true, transport: "probe" }, { name: "botical", online: true, transport: "probe" }]);
    expect(out[0]).toEqual({ name: "yacht", online: true, reach: "cyberdeck", transport: "probe" });
    expect(out[1]).toEqual({ name: "botical", online: true, reach: "cyberdeck", transport: "probe" });
    expect(out[2]).toBe(hosts[2]);
    expect(out[3]).toBe(hosts[3]);
  });

  test("a silent peer fills in unknown as offline and never overrides the manifest", () => {
    const out = withPeerLiveness(hosts, [{ name: "botical", online: false }, { name: "clipper", online: false }, { name: "yacht", online: false }]);
    expect(out.map((h) => h.online)).toEqual([false, false, true, null]);
    expect(out[1].reach).toBeUndefined();
  });
});

describe("hostsSentence", () => {
  test("counts checked machines, names the down one with why, and keeps the phone apart", () => {
    const out = hostsSentence([
      { name: "yacht", online: true }, { name: "clipper", online: true, reach: "cyberdeck" }, { name: "agentic", online: true, reach: "ssh", ssh: "agent.hm" },
      { name: "starlight", online: false, ssh: "starlight" }, { name: "jetpack", kind: "phone", online: null },
    ]);
    expect(out.sentence).toBe("3 of 4 machines up, starlight down (no answer over the tailnet, Cyberdeck or ssh); the phone jetpack is not checked from here");
    expect(out).toMatchObject({ down: ["starlight"], unchecked: ["jetpack"], viaCyberdeck: ["clipper"], viaSsh: ["agentic"] });
  });

  test("all up, several down, alias-less hosts and nothing checked", () => {
    expect(hostsSentence([{ name: "a", online: true }, { name: "b", online: true }]).sentence).toBe("All 2 machines up");
    expect(hostsSentence([{ name: "a", online: true }, { name: "b", online: false, ssh: "b" }, { name: "c", online: false, ssh: "c" }]).sentence)
      .toBe("1 of 3 machines up, b and c down (no answer over the tailnet, Cyberdeck or ssh)");
    expect(hostsSentence([{ name: "x", online: null }]).sentence).toBe("No machine could be checked; x cannot be checked from here (no ssh alias)");
  });
});
