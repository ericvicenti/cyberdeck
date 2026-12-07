// The Disks view's picture of one machine: what `df` cannot say.
//
//   - drives: every physical disk (model, serial, size), what it is used for (a pool, a mount, nothing)
//     and its SMART counters. A drive can pass SMART's own verdict while sectors wait to be remapped
//     (iris sdj, 2026-10), so the counters are reported, not only the verdict.
//   - pools: each ZFS pool's top-level vdevs. A pool is only as safe as its least redundant vdev: one
//     single-disk vdev means one dead disk loses the pool.
//   - breakdowns: the biggest folders of each volume (three levels), from one low-priority `du` per volume
//     in the daemon's shared du queue, kept for BREAKDOWN_TTL_MS. A walk that hits its time limit keeps
//     the folders it finished and says it is partial.
//
// Everything here reads; nothing is written to any disk but the daemon's own sqlite cache.
import type { Database } from "bun:sqlite";
import { existsSync } from "fs";
import { platform } from "os";
import { lowPriority, serialDu } from "./indexer/du";
import type { DiskInfo } from "./api/dashboard";

export type SmartInfo = {
  /** The drive's own overall verdict; null when it gave none. */
  passed: boolean | null;
  powerOnHours?: number;
  /** Sectors already remapped (attribute 5). */
  reallocated?: number;
  /** Sectors that failed to read and wait to be remapped (197). */
  pending?: number;
  /** Sectors that could not be read at all (198), or NVMe media errors. */
  uncorrectable?: number;
  tempC?: number;
  /** SSD life used, percent. */
  wearPercent?: number;
};
export type Drive = {
  name: string;
  model: string;
  serial: string;
  sizeBytes: number;
  kind: "hdd" | "ssd";
  /** "pool ambience", "/media/eric/migrate2", "not mounted (ext4, swap)". */
  use: string;
  pool?: string;
  /** The pool's own state for this device (ONLINE, DEGRADED, FAULTED). */
  poolState?: string;
  mounted: boolean;
  /** Null when SMART could not be read (no smartctl, no rights). */
  smart: SmartInfo | null;
};
export type Vdev = { name: string; kind: "disk" | "mirror" | "raidz"; state: string; sizeBytes: number; allocBytes: number; devices: string[] };
export type Pool = {
  name: string;
  health: string;
  sizeBytes: number;
  allocBytes: number;
  freeBytes: number;
  vdevs: Vdev[];
  /** "none": no vdev survives a dead disk; "partial": some do; "full": all do. */
  redundancy: "none" | "partial" | "full";
  /** Files with permanent errors (count; the first few paths in `errorFiles`). */
  errorCount: number;
  errorFiles: string[];
  /** The `scan:` line of `zpool status`: when it was last scrubbed and what that found. */
  scan: string;
};
export type FolderSize = { path: string; bytes: number; children: FolderSize[] };
export type Breakdown = {
  mount: string;
  measuredAt: number | null;
  state: "ready" | "measuring";
  /** The walk hit its time limit or could not read everything: the folders are a lower bound. */
  partial: boolean;
  entries: FolderSize[];
  /** Set when this volume is only walked on request, with the reason. */
  hold?: string;
};
export type NetworkMount = { source: string; mount: string; totalBytes: number; usedBytes: number; freeBytes: number };
export type DiskMap = { at: number; os: string; volumes: DiskInfo[]; network: NetworkMount[]; breakdowns: Breakdown[]; drives: Drive[]; pools: Pool[]; /** SMART needs root: false when the daemon cannot sudo without a password. */ smartReadable: boolean };

// ---------------------------------------------------------------- parsers ----

/** How many folder levels a walk reports. */
export const WALK_DEPTH = 3;

/**
 * `du -xk -d N <mount>` -> the mount's folders as a tree, biggest first, at most `top` per folder and nothing under
 * `minBytes`. Lines may be missing (a killed walk): a folder whose own total never printed is the sum of the children
 * that did. A folder that is almost entirely one subfolder (/home -> /home/eric) is replaced by that subfolder, so
 * each level shown is a real choice.
 */
export function parseDu(text: string, mount: string, minBytes = 1024 ** 3, top = 8): FolderSize[] {
  const base = mount === "/" ? "" : mount.replace(/\/+$/, "");
  type Node = FolderSize & { seen: boolean };
  const nodes = new Map<string, Node>();
  const node = (path: string): Node => { let n = nodes.get(path); if (!n) { n = { path, bytes: 0, children: [], seen: false }; nodes.set(path, n); } return n; };
  for (const line of text.split("\n")) {
    const m = line.match(/^(\d+)\s+(.+)$/);
    if (!m || !m[2].startsWith(`${base}/`) || m[2].length === base.length + 1) continue;
    const n = node(m[2]);
    n.bytes = parseInt(m[1], 10) * 1024; n.seen = true;
  }
  // link children to parents, deepest first, so an unfinished parent can be summed from finished children
  const paths = [...nodes.keys()].sort((a, b) => b.split("/").length - a.split("/").length);
  const roots: Node[] = [];
  for (const path of paths) {
    const n = nodes.get(path)!, parent = path.slice(0, path.lastIndexOf("/"));
    if (!n.seen) n.bytes = n.children.reduce((sum, c) => sum + c.bytes, 0);
    if (parent === base) roots.push(n);
    else { const had = nodes.has(parent); const p = node(parent); p.children.push(n); if (!had) paths.push(parent); }
  }
  const tidy = (n: FolderSize): FolderSize => {
    let cur = n;
    for (;;) { const only = cur.children.find((c) => c.bytes >= cur.bytes * 0.9 && c.children.length > 0); if (!only) break; cur = only; }
    return { path: cur.path, bytes: cur.bytes, children: cur.children.filter((c) => c.bytes >= minBytes).sort((a, b) => b.bytes - a.bytes).slice(0, top).map(tidy) };
  };
  return roots.filter((r) => r.bytes >= minBytes).sort((a, b) => b.bytes - a.bytes).map(tidy);
}

/** `zpool list -vHp`: pool rows start at column 0, vdev rows with a tab; a mirror's members follow it with "-" for alloc. */
export function parseZpoolList(out: string): Pool[] {
  const pools: Pool[] = [];
  let group: Vdev | null = null;
  for (const line of out.split("\n")) {
    if (!line.trim()) continue;
    const f = line.split("\t");
    if (f[0]) {
      pools.push({ name: f[0], sizeBytes: Number(f[1]) || 0, allocBytes: Number(f[2]) || 0, freeBytes: Number(f[3]) || 0, health: f[9] ?? "UNKNOWN", vdevs: [], redundancy: "none", errorCount: 0, errorFiles: [], scan: "" });
      group = null;
      continue;
    }
    const pool = pools[pools.length - 1];
    const name = f[1];
    if (!pool || !name || /^(logs|cache|spares?|special|dedup)$/.test(name)) { group = null; continue; }
    const state = f[10] ?? "UNKNOWN";
    if (/^(mirror|raidz\d?|draid)/.test(name)) {
      group = { name, kind: name.startsWith("mirror") ? "mirror" : "raidz", state, sizeBytes: Number(f[2]) || 0, allocBytes: Number(f[3]) || 0, devices: [] };
      pool.vdevs.push(group);
    } else if (f[3] === "-" && group) group.devices.push(name);
    else { group = null; pool.vdevs.push({ name, kind: "disk", state, sizeBytes: Number(f[2]) || 0, allocBytes: Number(f[3]) || 0, devices: [name] }); }
  }
  for (const p of pools) {
    const safe = p.vdevs.filter((v) => v.kind !== "disk").length;
    p.redundancy = p.vdevs.length && safe === p.vdevs.length ? "full" : safe ? "partial" : "none";
  }
  return pools;
}

/** `zpool status -v`: each pool's scan line, per-device state and the files with permanent errors. */
export function parseZpoolStatus(out: string): Map<string, { scan: string; states: Map<string, string>; errorCount: number; errorFiles: string[] }> {
  const pools = new Map<string, { scan: string; states: Map<string, string>; errorCount: number; errorFiles: string[] }>();
  let cur: { scan: string; states: Map<string, string>; errorCount: number; errorFiles: string[] } | null = null;
  let section = "";
  for (const line of out.split("\n")) {
    const pool = line.match(/^\s*pool:\s+(\S+)/);
    if (pool) { cur = { scan: "", states: new Map(), errorCount: 0, errorFiles: [] }; pools.set(pool[1], cur); section = ""; continue; }
    if (!cur) continue;
    const head = line.match(/^\s*(state|status|action|see|scan|config|errors):\s*(.*)$/);
    if (head) {
      section = head[1];
      if (section === "scan") cur.scan = head[2];
      if (section === "errors") { const n = head[2].match(/^(\d+) data errors/); if (n) cur.errorCount = parseInt(n[1], 10); }
      continue;
    }
    if (section === "scan" && line.trim()) cur.scan += ` ${line.trim()}`;
    if (section === "config") { const d = line.match(/^\s+(\S+)\s+(ONLINE|DEGRADED|FAULTED|OFFLINE|UNAVAIL|REMOVED)\b/); if (d) cur.states.set(d[1].replace(/^\/dev\//, ""), d[2]); }
    if (section === "errors" && line.trim().startsWith("/")) { cur.errorCount = Math.max(cur.errorCount, cur.errorFiles.length + 1); if (cur.errorFiles.length < 20) cur.errorFiles.push(line.trim()); else cur.errorCount++; }
  }
  for (const p of pools.values()) p.errorCount = Math.max(p.errorCount, p.errorFiles.length);
  return pools;
}

/** `smartctl -j -H -A` (ATA attribute table or the NVMe health log). */
export function parseSmart(json: unknown): SmartInfo | null {
  const j = json as { smart_status?: { passed?: boolean }; power_on_time?: { hours?: number }; temperature?: { current?: number }; ata_smart_attributes?: { table?: { id: number; raw?: { value?: number } }[] }; nvme_smart_health_information_log?: { percentage_used?: number; media_errors?: number; power_on_hours?: number; temperature?: number } } | null;
  if (!j || typeof j !== "object" || (!j.smart_status && !j.ata_smart_attributes && !j.nvme_smart_health_information_log)) return null;
  const attr = (id: number) => j.ata_smart_attributes?.table?.find((a) => a.id === id)?.raw?.value;
  const nvme = j.nvme_smart_health_information_log;
  const s: SmartInfo = { passed: typeof j.smart_status?.passed === "boolean" ? j.smart_status.passed : null };
  const set = <K extends keyof SmartInfo>(k: K, v: SmartInfo[K] | undefined) => { if (v !== undefined && v !== null) s[k] = v; };
  set("powerOnHours", j.power_on_time?.hours ?? nvme?.power_on_hours);
  set("tempC", j.temperature?.current ?? nvme?.temperature);
  set("reallocated", attr(5));
  set("pending", attr(197));
  set("uncorrectable", attr(198) ?? nvme?.media_errors);
  set("wearPercent", nvme?.percentage_used);
  return s;
}

type LsblkDev = { name: string; size?: number; type?: string; model?: string | null; serial?: string | null; rota?: boolean; fstype?: string | null; mountpoint?: string | null; children?: LsblkDev[] };

/** `lsblk -J -b -o NAME,SIZE,TYPE,MODEL,SERIAL,ROTA,FSTYPE,MOUNTPOINT` -> physical drives (no loops, roms or zvols) and what each holds. */
export function parseLsblk(json: unknown, pools: Pool[] = [], states = new Map<string, string>()): Drive[] {
  const devs = ((json as { blockdevices?: LsblkDev[] } | null)?.blockdevices ?? []).filter((d) => d.type === "disk" && !/^(loop|zd|ram|zram)/.test(d.name));
  return devs.map((d) => {
    const parts = [d, ...(d.children ?? []).flatMap((c) => [c, ...(c.children ?? [])])];
    const mounts = parts.map((p) => p.mountpoint).filter((m): m is string => !!m && m !== "[SWAP]");
    const pool = pools.find((p) => p.vdevs.some((v) => v.devices.some((n) => n === d.name || parts.some((x) => x.name === n))));
    const fstypes = [...new Set(parts.map((p) => p.fstype).filter((t): t is string => !!t && t !== "zfs_member"))];
    const use = pool ? `pool ${pool.name}` : mounts.length ? mounts.join(", ") : `not mounted${fstypes.length ? ` (${fstypes.join(", ")})` : ""}`;
    const poolState = states.get(d.name) ?? parts.map((p) => states.get(p.name)).find(Boolean);
    return { name: d.name, model: (d.model ?? "").trim(), serial: (d.serial ?? "").trim(), sizeBytes: d.size ?? 0, kind: d.rota ? "hdd" : "ssd", use, ...(pool ? { pool: pool.name } : {}), ...(poolState ? { poolState } : {}), mounted: !!pool || mounts.length > 0, smart: null };
  });
}

/** macOS `system_profiler SPStorageDataType -json` -> one drive per physical device. */
export function parseMacStorage(json: unknown): Drive[] {
  const rows = (json as { SPStorageDataType?: { mount_point?: string; size_in_bytes?: number; physical_drive?: { device_name?: string; medium_type?: string; smart_status?: string; is_internal_disk?: string } }[] } | null)?.SPStorageDataType ?? [];
  const drives = new Map<string, Drive>();
  for (const r of rows) {
    const p = r.physical_drive;
    if (!p?.device_name || /^\/(System\/Volumes\/(?!Data)|private\/var|Library\/Developer)/.test(r.mount_point ?? "")) continue;
    const key = `${p.device_name}:${r.size_in_bytes}`;
    const d = drives.get(key) ?? { name: p.device_name, model: p.device_name, serial: "", sizeBytes: r.size_in_bytes ?? 0, kind: p.medium_type === "ssd" ? "ssd" as const : "hdd" as const, use: "", mounted: true, smart: p.smart_status ? { passed: p.smart_status === "Verified" ? true : p.smart_status === "Failing" ? false : null } : null };
    const mount = r.mount_point === "/System/Volumes/Data" ? "/" : r.mount_point ?? "";
    if (mount && !d.use.split(", ").includes(mount)) d.use = d.use ? `${d.use}, ${mount}` : mount;
    drives.set(key, d);
  }
  return [...drives.values()];
}

/** `df -Pk -t nfs…` rows -> network mounts (shown apart: they are another machine's disk). */
export function parseNetworkDf(out: string): NetworkMount[] {
  return out.trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((f) => f.length >= 6 && /^\d+$/.test(f[1]) && (f[0].includes(":/") || f[0].startsWith("//")))
    .map((f) => ({ source: f[0], mount: f.slice(5).join(" "), totalBytes: Number(f[1]) * 1024, usedBytes: Number(f[2]) * 1024, freeBytes: Number(f[3]) * 1024 }));
}

// ---------------------------------------------------------------- readers ----

async function run(argv: string[], timeoutMs = 20_000): Promise<{ ok: boolean; out: string; killed: boolean }> {
  try {
    const p = Bun.spawn(argv, { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
    const timer = setTimeout(() => p.kill(), timeoutMs);
    const out = await new Response(p.stdout).text();
    const code = await p.exited;
    clearTimeout(timer);
    return { ok: code === 0, out, killed: !!p.signalCode };
  } catch { return { ok: false, out: "", killed: false }; }
}

let sudoOk: Promise<boolean> | null = null;
/** Whether the daemon's user can sudo without a password (asked once). */
export const canSudo = () => (sudoOk ??= process.env.CYBERDECK_DRIVES_SUDO === "0" ? Promise.resolve(false) : run(["sudo", "-n", "true"], 5000).then((r) => r.ok));

const HARDWARE_TTL_MS = 30 * 60_000;
let hardware: { at: number; value: Pick<DiskMap, "drives" | "pools" | "network" | "smartReadable"> } | null = null;

/** Drives, pools and network mounts of this machine; SMART is read through `sudo -n smartctl` where that works. Cached 30 min. */
export async function readHardware(fresh = false): Promise<Pick<DiskMap, "drives" | "pools" | "network" | "smartReadable">> {
  if (hardware && !fresh && Date.now() - hardware.at < HARDWARE_TTL_MS) return hardware.value;
  let value: Pick<DiskMap, "drives" | "pools" | "network" | "smartReadable">;
  if (platform() === "darwin") {
    // launchd gives the daemon a PATH without /usr/sbin
    const sp = await run([existsSync("/usr/sbin/system_profiler") ? "/usr/sbin/system_profiler" : "system_profiler", "SPStorageDataType", "-json"], 30_000);
    let json: unknown = null;
    try { json = JSON.parse(sp.out); } catch {}
    const net = await run(["df", "-Pk", "-T", "nfs,smbfs,afpfs"]);
    value = { drives: parseMacStorage(json), pools: [], network: parseNetworkDf(net.out), smartReadable: true };
  } else {
    const sudo = await canSudo();
    const [list, status, blk, net] = await Promise.all([
      run(["zpool", "list", "-vHp"]),
      run([...(sudo ? ["sudo", "-n"] : []), "zpool", "status", "-v"]),
      run(["lsblk", "-J", "-b", "-o", "NAME,SIZE,TYPE,MODEL,SERIAL,ROTA,FSTYPE,MOUNTPOINT"]),
      run(["df", "-Pk", "-t", "nfs", "-t", "nfs4", "-t", "cifs"], 10_000),
    ]);
    const pools = list.ok ? parseZpoolList(list.out) : [];
    const stat = parseZpoolStatus(status.out);
    const states = new Map<string, string>();
    for (const p of pools) {
      const s = stat.get(p.name);
      if (!s) continue;
      p.scan = s.scan; p.errorCount = s.errorCount; p.errorFiles = s.errorFiles;
      for (const [dev, st] of s.states) states.set(dev, st);
    }
    let json: unknown = null;
    try { json = JSON.parse(blk.out); } catch {}
    const drives = parseLsblk(json, pools, states);
    const smartctl = ["/usr/sbin/smartctl", "/usr/bin/smartctl", "/sbin/smartctl"].find((p) => existsSync(p));
    if (sudo && smartctl) {
      for (const d of drives) {
        // smartctl's exit code is a bit mask of findings, not success: read the JSON whatever it is
        const r = await run(["sudo", "-n", smartctl, "-j", "-H", "-A", `/dev/${d.name}`], 15_000);
        try { d.smart = parseSmart(JSON.parse(r.out)); } catch {}
      }
    }
    value = { drives, pools, network: parseNetworkDf(net.out), smartReadable: !!(sudo && smartctl) };
  }
  hardware = { at: Date.now(), value };
  return value;
}

// ------------------------------------------------------------- breakdowns ----

/** How long a volume's folder sizes stay good. */
export const BREAKDOWN_TTL_MS = 24 * 3600_000;
/** One volume's walk gets this long; what it measured by then is kept as a partial answer. */
const WALK_TIMEOUT_MS = Number(process.env.CYBERDECK_WALK_TIMEOUT_MS) || 120 * 60_000;

function ensure(db: Database) {
  db.run("CREATE TABLE IF NOT EXISTS volume_walks (mount TEXT PRIMARY KEY, at INTEGER NOT NULL, took INTEGER NOT NULL, partial INTEGER NOT NULL, entries TEXT NOT NULL)");
}
const walking = new Map<string, Promise<void>>();

/** macOS keeps everything a user can fill on the Data volume; `/` itself is the sealed system snapshot. */
const walkRoot = (mount: string) => (mount === "/" && platform() === "darwin" ? "/System/Volumes/Data" : mount);

async function walk(db: Database, mount: string) {
  const root = walkRoot(mount);
  const sudo = await canSudo();
  let started = Date.now();
  const r = await serialDu(() => { started = Date.now(); return run([...(sudo ? ["sudo", "-n"] : []), ...lowPriority(), "du", "-xk", "-d", String(WALK_DEPTH), root], WALK_TIMEOUT_MS); });
  const strip = (e: FolderSize): FolderSize => ({ path: e.path.slice(root.length) || "/", bytes: e.bytes, children: e.children.map(strip) });
  const entries = root === mount ? parseDu(r.out, root) : parseDu(r.out, root).map(strip);
  ensure(db);
  // du exits non-zero when it could not read something: without root that is the normal case, and the sizes are a lower bound
  db.query("INSERT INTO volume_walks (mount, at, took, partial, entries) VALUES (?, ?, ?, ?, ?) ON CONFLICT(mount) DO UPDATE SET at = excluded.at, took = excluded.took, partial = excluded.partial, entries = excluded.entries")
    .run(mount, Date.now(), Date.now() - started, r.killed || !r.ok ? 1 : 0, JSON.stringify(entries));
}

/** A walk that took an hour is not repeated daily: a volume is re-walked after the TTL or 50 times its last walk, whichever is longer. */
export const walkStale = (age: number, took: number) => age > Math.max(BREAKDOWN_TTL_MS, took * 50);

/** Why a volume is never walked on its own: too small to matter, or on a pool that is not healthy (a long walk is load a failing disk should not get unasked). */
export function walkHold(v: Pick<DiskInfo, "totalBytes" | "poolHealth">): string | null {
  if (v.totalBytes < 4 * 1024 ** 3) return "too small to measure";
  if (v.poolHealth && v.poolHealth !== "ONLINE") return `pool is ${v.poolHealth}`;
  return null;
}

/**
 * Each volume's stored folder sizes. Unless `measure` is false, starts a background walk for a volume that has none or
 * a stale one and is not held (`walkHold`); `fresh: true` re-walks every volume not held, `fresh: "<mount>"` that one
 * volume whatever its hold (the person asked).
 */
export function breakdowns(db: Database, volumes: Pick<DiskInfo, "mount" | "totalBytes" | "poolHealth">[], opts: { fresh?: boolean | string; measure?: boolean } = {}): Breakdown[] {
  ensure(db);
  return volumes.map((v) => {
    const mount = v.mount, hold = walkHold(v);
    const row = db.query("SELECT at, took, partial, entries FROM volume_walks WHERE mount = ?").get(mount) as { at: number; took: number; partial: number; entries: string } | null;
    const due = opts.fresh === mount || (!hold && (opts.fresh === true || !row || walkStale(Date.now() - row.at, row.took)));
    if (opts.measure !== false && !walking.has(mount) && due) {
      const job = walk(db, mount).catch(() => {}).finally(() => walking.delete(mount));
      walking.set(mount, job);
    }
    return { mount, measuredAt: row?.at ?? null, state: walking.has(mount) ? "measuring" : "ready", partial: !!row?.partial, entries: row ? JSON.parse(row.entries) : [], ...(hold ? { hold } : {}) };
  });
}

/** Wait for the walks in flight (tests). */
export const walksDone = () => Promise.all([...walking.values()]);

/** This machine's whole picture. `measure: false` reports stored folder sizes without starting walks. */
export async function diskMap(db: Database, volumes: DiskInfo[], opts: { fresh?: boolean | string; measure?: boolean } = {}): Promise<DiskMap> {
  const hw = await readHardware(opts.fresh === true);
  return { at: Date.now(), os: platform(), volumes, breakdowns: breakdowns(db, volumes, opts), ...hw };
}
