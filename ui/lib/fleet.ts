// Fleet-wide data for the views: the node list (shared, cached), a fan-out query that asks
// every reachable machine and keeps each machine's answer (or failure) separately, and the
// Deck overview from whichever node has the Deck checkout.
//
// Partial availability is the rule: one slow or dead peer never blanks what the others
// answered, and a node's last good answer stays on screen (marked stale) while it fails.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiOn, ApiError, readPrivateNode } from "./api";
import { rememberNodeNames } from "./navigation";
import type { Overview } from "./control";
import type { NodeAnswer, NodeRef } from "../../src/shared/fleetview";

export type FleetNode = { id: string; name: string; online: boolean; probe_device?: string | null };
export type FleetNodes = { self: { nodeId: string; name: string; commit?: string; urls?: string[] }; nodes: FleetNode[] };
/** A machine requests can go to: this one (id "") first, then every paired node. */
export type Target = NodeRef & { online: boolean; self: boolean };

// ---- /api/fleet/nodes, shared by every view on the page ----
let cache: { at: number; value: FleetNodes } | null = null;
let inflight: Promise<FleetNodes> | null = null;
const listeners = new Set<(f: FleetNodes) => void>();

export function fetchNodes(maxAgeMs = 20_000): Promise<FleetNodes> {
  if (cache && Date.now() - cache.at < maxAgeMs) return Promise.resolve(cache.value);
  if (!inflight) {
    inflight = api<FleetNodes>("/api/fleet/nodes")
      .then((f) => {
        if (!f?.self || typeof f.self.name !== "string" || !Array.isArray(f.nodes) ||
            f.nodes.some(n => !n || typeof n.id !== "string" || !n.id || typeof n.name !== "string" || typeof n.online !== "boolean")) {
          throw new Error("The machine list is invalid.");
        }
        cache = { at: Date.now(), value: f };
        rememberNodeNames([{ id: "", name: f.self.name }, ...f.nodes]);
        listeners.forEach((l) => l(f));
        return f;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}
/** Pairing flows and tests: forget the cached node list so the next read is fresh. */
export const invalidateNodes = () => { cache = null; };
/** After pairing or unpairing: re-read the node list now and tell every subscriber (views, session pollers). */
export const refreshNodes = () => { invalidateNodes(); return fetchNodes().catch(() => null); };
/** Be told whenever the node list is re-read (any view's refresh, pairing). Returns the unsubscribe. */
export function subscribeNodes(listener: (f: FleetNodes) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function targetsOf(f: FleetNodes | null, selfName = "local"): Target[] {
  return [{ id: "", name: f?.self.name ?? selfName, online: true, self: true }, ...(f?.nodes ?? []).map((n) => ({ id: n.id, name: n.name, online: n.online, self: false }))];
}

export function useFleet(intervalMs = 30_000): { fleet: FleetNodes | null; targets: Target[]; error: string | null; unauthorized: boolean; refresh: () => Promise<void> } {
  const [fleet, setFleet] = useState<FleetNodes | null>(cache?.value ?? null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = () => fetchNodes().then((f) => { if (alive) { setFleet(f); setError(null); } }).catch((e) => { if (alive) setError(e instanceof Error ? e : new Error(String(e))); });
    tick();
    const iv = setInterval(tick, intervalMs);
    const on = (f: FleetNodes) => { if (alive) { setFleet(f); setError(null); } };
    listeners.add(on);
    return () => { alive = false; clearInterval(iv); listeners.delete(on); };
  }, [intervalMs]);
  const targets = useMemo(() => targetsOf(fleet), [fleet]);
  const refresh = async () => { invalidateNodes(); try { setFleet(await fetchNodes()); setError(null); } catch (e) { setError(e instanceof Error ? e : new Error(String(e))); } };
  return { fleet, targets, error: error?.message ?? null, unauthorized: error instanceof ApiError && error.status === 401, refresh };
}

// ---- fan-out ----
export type NodeResult<T> = NodeAnswer<T> & { online: boolean; loading: boolean; at: number | null; status?: number };

export type FleetQueryOpts<T = unknown> = {
  validate?: (value: T) => boolean;
  intervalMs?: number;
  timeoutMs?: number;
  /** Ask only this node ("" = local); default: every online node. */
  only?: string | null;
  enabled?: boolean;
  /** Re-run when any of these change. */
  deps?: unknown[];
  /** Local 401: the page is locked out. */
  onLocked?: () => void;
};

/** Ask every reachable node for `path`. Each node's row keeps its last good answer when a refresh fails. */
export function useFleetQuery<T>(path: string, opts: FleetQueryOpts<T> = {}): { results: NodeResult<T>[]; targets: Target[]; refresh: () => void; loading: boolean } {
  const { intervalMs = 15_000, timeoutMs = 12_000, only = null, enabled = true, deps = [], onLocked, validate } = opts;
  const { targets } = useFleet();
  const [rows, setRows] = useState<Record<string, NodeResult<T>>>({});
  const [gen, setGen] = useState(0);
  const lockedRef = useRef(onLocked);
  lockedRef.current = onLocked;
  const wanted = useMemo(() => targets.filter((t) => only == null ? true : t.id === only), [targets, only]);
  const wantedKey = wanted.map((t) => `${t.id}:${t.online ? 1 : 0}:${t.name}`).join(",");

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const requests = new Map<string, number>();
    const askOne = async (t: Target) => {
      const generation = (requests.get(t.id) || 0) + 1;
      requests.set(t.id, generation);
      const current = () => alive && requests.get(t.id) === generation;
      const lockOwner = lockedRef.current;
      if (!t.online) {
        setRows((m) => ({ ...m, [t.id]: { node: { id: t.id, name: t.name }, data: m[t.id]?.data ?? null, error: `${t.name} is offline`, online: false, loading: false, at: m[t.id]?.at ?? null } }));
        return;
      }
      setRows((m) => ({ ...m, [t.id]: { node: { id: t.id, name: t.name }, data: m[t.id]?.data ?? null, error: m[t.id]?.error ?? null, online: true, loading: true, at: m[t.id]?.at ?? null } }));
      try {
        const signal = AbortSignal.timeout(timeoutMs);
        const data = only === t.id ? await readPrivateNode<T>(t.id, path, signal) : await apiOn<T>(t.id, path, { signal });
        if (!current()) return;
        if (validate && !validate(data)) throw new Error("The machine returned invalid data.");
        setRows((m) => ({ ...m, [t.id]: { node: { id: t.id, name: t.name }, data, error: null, online: true, loading: false, at: Date.now() } }));
      } catch (e) {
        if (!current()) return;
        if ((t.id === "" || only === t.id) && e instanceof ApiError && e.status === 401) lockOwner?.();
        const error = e instanceof Error ? e.message : String(e);
        const denied = e instanceof ApiError && (e.status === 401 || e.status === 403);
        setRows((m) => ({ ...m, [t.id]: { node: { id: t.id, name: t.name }, data: denied ? null : m[t.id]?.data ?? null, error, status: e instanceof ApiError ? e.status : undefined, online: true, loading: false, at: denied ? null : m[t.id]?.at ?? null } }));
      }
    };
    const tick = () => { if (document.visibilityState === "visible") wanted.forEach(askOne); };
    tick();
    const iv = setInterval(tick, intervalMs);
    return () => { alive = false; clearInterval(iv); };
  }, [path, wantedKey, only, enabled, gen, intervalMs, timeoutMs, validate, ...deps]);

  const results = useMemo(() => wanted.map((t) => rows[t.id] ?? { node: { id: t.id, name: t.name }, data: null, error: t.online ? null : `${t.name} is offline`, online: t.online, loading: t.online, at: null }), [wanted, rows]);
  const loading = results.some((r) => r.loading && r.data == null);
  return { results, targets, refresh: () => setGen((g) => g + 1), loading };
}

// ---- the Deck overview: fleet-wide content, read from the first node that has the checkout ----
export type OverviewSource = { node: string; nodeName: string };
export function useOverview(onLocked?: () => void, intervalMs = 30_000): { overview: Overview | null; source: OverviewSource | null; error: string | null; refresh: () => void } {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [source, setSource] = useState<OverviewSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gen, setGen] = useState(0);
  const lockedRef = useRef(onLocked);
  lockedRef.current = onLocked;
  useEffect(() => {
    const lifetime = new AbortController();
    let generation = 0;
    let published = 0;
    // The Deck CLI can take 60 seconds. Shorter polling intervals must not
    // starve a slow, successful first read or overwrite a newer result.
    const readSignal = () => AbortSignal.any([lifetime.signal, AbortSignal.timeout(75_000)]);
    const load = async () => {
      const request = ++generation;
      const lockOwner = lockedRef.current;
      const current = () => !lifetime.signal.aborted && request >= published;
      const show = (value: Overview, node: string, nodeName: string) => {
        if (!current()) return;
        published = request;
        setOverview(value); setSource({ node, nodeName }); setError(null);
      };
      const fail = (error: unknown) => {
        if (!current() || request !== generation) return;
        published = request;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          setOverview(null);
          setSource(null);
          if (error.status === 401) lockOwner?.();
        }
        setError(error instanceof Error ? error.message : String(error));
      };
      try {
        show(await api<Overview>("/api/control/overview", { signal: readSignal() }), "", "");
        return;
      } catch (e) {
        if (!current()) return;
        if (!(e instanceof ApiError && e.status === 404)) { fail(e); return; }
      }
      // With no local Deck, prefer the first readable peer. Retain the reason
      // when a peer denied the read instead of declaring the checkout missing.
      let fleet: FleetNodes;
      try { fleet = await fetchNodes(); } catch (e) { fail(e); return; }
      let failure: unknown;
      for (const node of fleet.nodes.filter(n => n.online)) {
        if (!current()) return;
        try {
          show(await readPrivateNode<Overview>(node.id, "/api/control/overview", readSignal()), node.id, node.name);
          return;
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) { fail(e); return; }
          if (e instanceof ApiError && e.status === 403) failure = e;
          else if (!failure && !(e instanceof ApiError && e.status === 404)) failure = e;
        }
      }
      fail(failure ?? new Error("No fleet dir configured on this node (set fleetDir in ~/.cyberdeck/config.json), and no paired node has one."));
    };
    load();
    const iv = setInterval(load, intervalMs);
    return () => { lifetime.abort(); clearInterval(iv); };
  }, [gen, intervalMs]);
  return { overview, source, error, refresh: () => setGen((g) => g + 1) };
}

/** Directories worth offering as a cwd, from the Deck projects (plain repo names under ~/Code). */
export function projectDirs(ov: Overview | null): string[] {
  if (!ov) return [];
  const home = ov.fleetDir.replace(/\/Code\/[^/]+$/, "");
  const dirs = new Set<string>([`${home}/Code`]);
  for (const p of ov.projects) for (const g of p.repos) if (!g.includes("*")) dirs.add(`${home}/Code/${g}`);
  return [...dirs];
}
