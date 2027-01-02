// Host liveness in `deck status` comes from the tailnet, but the fleet's peers now talk over Probe
// (yacht has had no Tailscale since 2026-10-29, botical has no tailnet name at all), so the manifest
// says "offline" or "unknown" for machines Cyberdeck is talking to right now. A paired node that
// answered settles it: that host is online, reached by Cyberdeck. Shared by the MCP `fleet_status`
// tool (what the voice agent and the daily check-in read) and the Desk's Fleet glance.

/** A paired Cyberdeck node and whether it answered just now (`transport` = how it was reached). */
export type PeerSeen = { name: string; online: boolean; transport?: "probe" | "http" };

export type Live<H> = H & { reach?: "cyberdeck"; transport?: "probe" | "http" };

/**
 * `hosts` with every host the manifest does not call online, but whose paired node answered, marked
 * `online: true` + `reach: "cyberdeck"`. A peer that did not answer only fills in an unknown host;
 * it never overrides the manifest.
 */
export function withPeerLiveness<H extends { name: string; online?: boolean | null }>(hosts: H[], peers: PeerSeen[]): Live<H>[] {
  const seen = new Map(peers.map((p) => [p.name.toLowerCase(), p]));
  return hosts.map((h) => {
    const p = seen.get(h.name.toLowerCase());
    if (!p || h.online === true) return h;
    if (p.online) return { ...h, online: true, reach: "cyberdeck" as const, ...(p.transport ? { transport: p.transport } : {}) };
    return h.online == null ? { ...h, online: false } : h;
  });
}

/** A manifest host as `fleet_status` speaks of it: liveness plus how it was settled. */
export type SpokenHost = { name: string; kind?: string | null; ssh?: string | null; online?: boolean | null; reach?: "cyberdeck" | "ssh" };

const names = (xs: string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * The hosts half of the `fleet_status` sentence. A phone (or any host with no ssh alias that nothing
 * answered for) cannot be checked from here, so it is named apart instead of being counted as an
 * "unknown" machine; hosts settled by Cyberdeck over Probe or by a plain ssh answer say so.
 *   "7 of 8 machines up, starlight down (no answer over the tailnet, Cyberdeck or ssh);
 *    the phone jetpack is not checked from here"
 */
export function hostsSentence(hosts: SpokenHost[]): { sentence: string; up: string[]; down: string[]; unchecked: string[]; viaCyberdeck: string[]; viaSsh: string[] } {
  const unchecked = hosts.filter((h) => h.online !== true && h.online !== false).map((h) => h.name);
  const counted = hosts.filter((h) => h.online === true || h.online === false);
  const up = counted.filter((h) => h.online === true).map((h) => h.name);
  const down = counted.filter((h) => h.online === false);
  const viaCyberdeck = hosts.filter((h) => h.online === true && h.reach === "cyberdeck").map((h) => h.name);
  const viaSsh = hosts.filter((h) => h.online === true && h.reach === "ssh").map((h) => h.name);
  const why = (h: SpokenHost) => (h.ssh ? "no answer over the tailnet, Cyberdeck or ssh" : "off the tailnet, no Cyberdeck answer and no ssh alias");
  const downPart = down.length
    ? `, ${down.length === 1 ? `${down[0].name} down (${why(down[0])})` : `${names(down.map((h) => h.name))} down (${why(down[0]) === why(down[down.length - 1]) ? why(down[0]) : "nothing answered"})`}`
    : "";
  const phones = hosts.filter((h) => unchecked.includes(h.name) && h.kind === "phone").map((h) => h.name);
  const others = unchecked.filter((n) => !phones.includes(n));
  const uncheckedPart = [
    phones.length ? `the phone ${names(phones)} ${phones.length === 1 ? "is" : "are"} not checked from here` : "",
    others.length ? `${names(others)} cannot be checked from here (no ssh alias)` : "",
  ].filter(Boolean).join(", ");
  const sentence = counted.length
    ? `${up.length === counted.length ? `All ${counted.length} machines up` : `${up.length} of ${counted.length} machines up`}${downPart}${uncheckedPart ? `; ${uncheckedPart}` : ""}`
    : `No machine could be checked${uncheckedPart ? `; ${uncheckedPart}` : ""}`;
  return { sentence, up, down: down.map((h) => h.name), unchecked, viaCyberdeck, viaSsh };
}
