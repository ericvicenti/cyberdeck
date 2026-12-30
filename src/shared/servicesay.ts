/**
 * The spoken summary of a service probe, for the `services` MCP tool (voice, the 07:00 check-in, the Monday digest).
 *
 * A host that did not answer the probe at all is one fact ("starlight did not answer, 7 services"), not seven
 * "unknown" services read out one by one; "all up" is only said when every service answered up.
 */

export type ProbeRow = { host: string; service: string; type?: string; state: string; ok: boolean | null; error?: string };

export type ServicesSummary = {
  /** Distinct services (a service probed twice on one host, two types in the manifest, counts once). */
  total: number;
  up: number;
  /** "service on host", sorted by host. */
  down: string[];
  /** Hosts where every service came back unreachable, with how many services that hides. */
  unreachable: { host: string; services: number }[];
  /** "service on host" whose state the probe could not tell, on hosts that did answer. */
  unknown: string[];
  sentence: string;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listOf = (items: string[], max = 5) =>
  items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} and ${items.length - max} more`;

/** Summarize probe rows. The sentence has no time prefix; the caller adds "Probe 2 minutes ago: ". */
export function summarizeServices(rows: ProbeRow[]): ServicesSummary {
  // One verdict per service on a host: up if any probe said up, else down if any said down, else unknown.
  const byKey = new Map<string, { host: string; service: string; ok: boolean | null; unreachable: boolean }>();
  for (const r of rows) {
    const key = `${r.host}\u0000${r.service}`;
    const prev = byKey.get(key);
    const ok = prev?.ok === true || r.ok === true ? true : prev?.ok === false || r.ok === false ? false : null;
    const unreachable = (prev ? prev.unreachable : true) && r.ok === null && r.state === "unreachable";
    byKey.set(key, { host: r.host, service: r.service, ok, unreachable });
  }
  const services = [...byKey.values()].sort((a, b) => a.host.localeCompare(b.host) || a.service.localeCompare(b.service));
  const hosts = new Map<string, typeof services>();
  for (const s of services) hosts.set(s.host, [...(hosts.get(s.host) ?? []), s]);
  const unreachable = [...hosts].filter(([, list]) => list.every((s) => s.ok === null && s.unreachable)).map(([host, list]) => ({ host, services: list.length }));
  const dark = new Set(unreachable.map((u) => u.host));
  const name = (s: { host: string; service: string }) => `${s.service} on ${s.host}`;
  const up = services.filter((s) => s.ok === true).length;
  const down = services.filter((s) => s.ok === false).map(name);
  const unknown = services.filter((s) => s.ok === null && !dark.has(s.host)).map(name);

  const total = services.length;
  let head: string;
  if (!total) head = "no services in the manifest";
  else if (up === total) head = `all ${plural(total, "service")} up`;
  else head = `${up} of ${plural(total, "service")} up, ${down.length ? `${down.length} down: ${listOf(down)}` : "none down"}`;
  const parts = [head];
  if (unreachable.length) {
    const hostList = unreachable.map((u) => `${u.host} (${plural(u.services, "service")})`);
    parts.push(`${listOf(hostList, 4)} did not answer`);
  }
  if (unknown.length) parts.push(`state unknown for ${listOf(unknown)}`);
  return { total, up, down, unreachable, unknown, sentence: parts.join("; ") + "." };
}
