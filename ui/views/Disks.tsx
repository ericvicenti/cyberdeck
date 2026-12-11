// Disks: how every machine's storage is being used, in one place.
//
// Top to bottom: fleet totals, what needs attention, a treemap of every volume (area = capacity, fill =
// how full), then each machine: its volumes split into their biggest folders, its ZFS pools by disk
// group, and its physical drives with SMART counters. Each node answers `/api/disks/map`; a node on an
// older build answers only `/api/disks`, and is shown with its volumes and a note.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { DiskInfo } from "../../src/daemon/api/dashboard";
import type { DiskMap, Drive, FolderSize, Pool } from "../../src/daemon/drives";
import { driveHealth, findings, segments, treemap, volumeLevel, worthShowing, type Finding } from "../../src/shared/diskview";
import { apiOn, fmtAgo } from "../lib/api";
import { useFleet, useFleetQuery } from "../lib/fleet";
import { fileTreeContains, routeHash, useRouteTitle } from "../lib/navigation";
import { diskKey, diskParams, readDiskSelection, selectDisk, type DiskTarget } from "../lib/disk-navigation";
import { storageRoute } from "../lib/storage";
import { HUD } from "../components/Widgets";

const GB = 1024 ** 3;
/** 1.8 TB, 215 GB, 640 MB: three significant figures at most, binary units under the familiar names. */
export function size(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1024 * GB) return `${(n / (1024 * GB)).toFixed(n >= 10 * 1024 * GB ? 0 : 1)} TB`;
  if (n >= GB) return `${(n / GB).toFixed(n >= 10 * GB ? 0 : 1)} GB`;
  return `${Math.max(1, Math.round(n / 1024 ** 2))} MB`;
}

const LEVEL_COLOR = { bad: HUD.red, warn: HUD.amber, ok: HUD.green, info: HUD.cyan, unknown: HUD.dim } as const;
/** Folder segments: distinct hues that stay apart from the red/amber/green used for health. */
const FOLDER_COLORS = ["#22d3ee", "#e879f9", "#818cf8", "#2dd4bf", "#f0abfc", "#60a5fa", "#a78bfa", "#5eead4"];

type Machine = { id: string; name: string; online: boolean; volumes: DiskInfo[] | null; map: DiskMap | null; error: string | null; loading: boolean; mapError: string | null; denied: boolean };
type Cell = { machine: Machine; disk: DiskInfo };

type Volume = Extract<DiskTarget, { kind: "volume" }>;
const DiskLinks = createContext<{
  opened: Map<string, DiskTarget>;
  href: (target: DiskTarget) => string;
} | null>(null);

const anchor = (target: DiskTarget) => "disks-" + encodeURIComponent(diskKey(target) + (target.kind === "volume" && target.folder ? JSON.stringify(target.folder) : ""));
const volumeTarget = (machine: Machine, disk: DiskInfo): Volume => ({
  kind: "volume", node: machine.id || "self", filesystem: disk.filesystem, mount: disk.mount,
});

function selectionStatus(target: DiskTarget, machines: Machine[], fleetReady: boolean, fleetError: string | null) {
  const machine = machines.find(m => (m.id || "self") === target.node);
  if (!machine) return fleetReady ? "Machine not paired" : fleetError ? "Machine list unavailable" : "Loading machine list";
  if (!machine.online) return "Machine offline";
  if (target.kind === "machine") return null;
  const mapUnavailable = machine.denied ? "Disk map access denied" : machine.loading ? "Reading disk map" : "Disk map unavailable";
  if (target.kind === "pool") {
    if (!machine.map) return mapUnavailable;
    const pool = machine.map.pools.find(p => p.name === target.pool);
    if (pool && (!target.errors || pool.errorFiles.length)) return null;
    return machine.mapError ? "Pool reading unavailable" : pool ? "No recorded error files" : "Pool not found";
  }
  const disk = machine.volumes?.find(d => d.mount === target.mount && d.filesystem === target.filesystem);
  if (!disk) {
    if (machine.denied && !machine.volumes) return "Disk map access denied";
    if (machine.loading) return "Reading disks";
    return machine.error || !machine.volumes ? "Volume reading unavailable" : "Volume not found";
  }
  const folder = target.folder;
  if (!folder) return null;
  if (!machine.map) return mapUnavailable;
  const b = machine.map.breakdowns.find(b => b.mount === target.mount);
  const visible = segments(disk, b).filter(p => p.kind === "folder");
  let entry = b?.entries.find(e => visible.some(p => p.key === e.path) && fileTreeContains(e.path, folder));
  while (entry && entry.path !== folder) entry = entry.children.find(c => fileTreeContains(c.path, folder));
  if (entry?.children.length) return null;
  if (machine.mapError) return "Folder reading unavailable";
  return !b?.measuredAt || b.partial || b.state === "measuring" ? "Folder measurement unavailable" : "Folder absent from measured breakdown";
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function Stat(props: { label: string; value: string; tone?: string; sub?: string }) {
  return (
    <div className="rounded-sm bg-zinc-950/70 px-3 py-2.5">
      <div className="hud-label">{props.label}</div>
      <div className="mt-1 font-mono text-lg tabular-nums" style={{ color: props.tone ?? "var(--color-zinc-100)" }}>{props.value}</div>
      {props.sub && <div className="mt-0.5 text-[10px] text-zinc-500">{props.sub}</div>}
    </div>
  );
}

/** A folder's biggest subfolders; one with measured contents opens in place. */
function FolderList({ parent, volume, folder }: { parent: FolderSize; volume: Volume; folder: string }) {
  const { href } = useContext(DiskLinks)!;
  return (
    <ul className="mt-2 space-y-0.5 border-l border-zinc-800 pl-3 text-[11px]">
      {parent.children.map((c) => {
        const expanded = fileTreeContains(c.path, folder);
        const row = <><span className="min-w-0 flex-1 truncate text-left text-zinc-300">{c.children.length ? (expanded ? "▾ " : "▸ ") : ""}{c.path}</span>
          <span className="hidden h-1 w-24 shrink-0 overflow-hidden rounded-sm bg-zinc-800 sm:block"><span className="block h-full bg-zinc-400" style={{ width: `${Math.min(100, (c.bytes / (parent.bytes || 1)) * 100)}%` }} /></span>
          <span className="w-16 shrink-0 text-right font-mono tabular-nums text-zinc-200">{size(c.bytes)}</span></>;
        return (
          <li key={c.path}>
            {c.children.length
              ? <a id={anchor({ ...volume, folder: c.path })} href={href({ ...volume, folder: expanded ? parent.path : c.path })} aria-expanded={expanded} className="flex min-h-6 w-full items-center gap-2 rounded-sm hover:bg-zinc-800 focus-visible:outline focus-visible:outline-sky-400">{row}</a>
              : <div className="flex min-h-6 items-center gap-2">{row}</div>}
            {expanded && <FolderList parent={c} volume={volume} folder={folder} />}
          </li>
        );
      })}
    </ul>
  );
}

/** One volume as parts of its capacity, with a legend that names every part. */
function UsageBar({ disk, map, volume, onMeasure }: { volume: Volume; disk: DiskInfo; map: DiskMap | null; onMeasure: () => void }) {
  const b = map?.breakdowns.find((x) => x.mount === disk.mount);
  const parts = segments(disk, b);
  const total = parts.reduce((n, p) => n + p.bytes, 0) || 1;
  let folder = 0;
  const colored = parts.map((p) => ({ ...p, color: p.kind === "folder" ? FOLDER_COLORS[folder++ % FOLDER_COLORS.length] : p.kind === "other" ? "#4b5673" : "transparent" }));
  const { opened, href } = useContext(DiskLinks)!;
  const selection = opened.get(diskKey(volume));
  const folderPath = selection?.kind === "volume" ? selection.folder : undefined;
  const entry = folderPath ? b?.entries.find(e => colored.some(p => p.key === e.path && p.kind === "folder") && fileTreeContains(e.path, folderPath)) : undefined;
  return (
    <div>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-sm bg-zinc-950/80 ring-1 ring-inset ring-zinc-800" role="img" aria-label={parts.map((p) => `${p.label} ${size(p.bytes)}`).join(", ")}>
        {colored.map((p) => <div key={p.key} title={`${p.label}: ${size(p.bytes)}`} className="h-full" style={{ width: `${(p.bytes / total) * 100}%`, background: p.color }} />)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-400">
        {colored.filter((p) => p.kind !== "free").map((p) => {
          const expandable = p.kind === "folder" && !!b?.entries.find((e) => e.path === p.key)?.children.length;
          const body = <><span className="inline-block h-2 w-2 shrink-0 rounded-[2px]" style={{ background: p.color }} /><span className="max-w-[16rem] truncate">{p.label}</span><span className="font-mono tabular-nums text-zinc-200">{size(p.bytes)}</span></>;
          return expandable
            ? <a key={p.key} id={anchor({ ...volume, folder: p.key })} href={href({ ...volume, folder: entry?.path === p.key ? undefined : p.key })} aria-expanded={entry?.path === p.key} className={`flex min-h-6 items-center gap-1.5 rounded-sm px-1 hover:bg-zinc-800 focus-visible:outline focus-visible:outline-sky-400 ${entry?.path === p.key ? "bg-zinc-800 text-zinc-100" : ""}`}>{body}</a>
            : <span key={p.key} className="flex min-h-6 items-center gap-1.5 px-1">{body}</span>;
        })}
      </div>
      {entry && folderPath && <FolderList parent={entry} volume={volume} folder={folderPath} />}
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[10px] text-zinc-500">
        <span>
          {!map ? "Folder sizes need a newer Cyberdeck on this machine."
            : !b ? "Folders not measured yet."
            : b.state === "measuring" ? (b.measuredAt ? `Re-measuring folders; these are from ${fmtAgo(b.measuredAt)}.` : "Measuring folders for the first time. A big disk takes minutes, a big archive hours.")
            : b.measuredAt === null ? (b.hold ? `Not measured on its own: ${b.hold}.` : "Folders not measured yet.")
            : `Folders measured ${fmtAgo(b.measuredAt)}${b.partial ? "; the walk was cut short or could not read everything, so sizes are a lower bound" : ""}.`}
        </span>
        {map && b && b.state === "ready" && <button type="button" className="min-h-6 rounded-sm px-1 text-zinc-400 underline decoration-zinc-700 underline-offset-2 hover:text-sky-300" onClick={onMeasure}>{b.measuredAt === null ? "Measure now" : "Measure again"}</button>}
      </p>
    </div>
  );
}

function PoolCard({ pool, drives, node }: { pool: Pool; drives: Drive[]; node: string }) {
  const { opened, href } = useContext(DiskLinks)!;
  const target: DiskTarget = { kind: "pool", node, pool: pool.name, errors: false };
  const current = opened.get(diskKey(target));
  const expanded = current?.kind === "pool" && current.errors;
  const total = pool.vdevs.reduce((n, v) => n + v.sizeBytes, 0) || 1;
  return (
    <div id={anchor(target)} className="rounded-sm bg-zinc-950/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="text-zinc-200">Pool <span className="font-mono">{pool.name}</span></span>
        <span className="font-mono" style={{ color: pool.health === "ONLINE" ? HUD.green : HUD.red }}>{pool.health}</span>
      </div>
      <div className="mt-2 flex h-9 w-full gap-[2px]" role="img" aria-label={`Disk groups of ${pool.name}`}>
        {pool.vdevs.map((v) => {
          const worst = v.devices.map((n) => drives.find((d) => d.name === n)).filter((d): d is Drive => !!d).map((d) => driveHealth(d).level);
          const level = v.state !== "ONLINE" || worst.includes("bad") ? "bad" : worst.includes("warn") ? "warn" : "ok";
          const fill = v.sizeBytes ? (v.allocBytes / v.sizeBytes) * 100 : 0;
          return (
            <div key={v.name} title={`${v.name}: ${v.kind === "disk" ? "single disk, no mirror" : `${v.kind} of ${v.devices.join(" + ")}`}, ${size(v.allocBytes)} of ${size(v.sizeBytes)}, ${v.state}`}
              className="relative h-full min-w-[6px] overflow-hidden rounded-[2px]" style={{ width: `${(v.sizeBytes / total) * 100}%`, background: `color-mix(in srgb, ${LEVEL_COLOR[level]} 14%, transparent)`, outline: v.kind === "disk" ? `1px dashed ${LEVEL_COLOR[level]}` : `1px solid ${LEVEL_COLOR[level]}`, outlineOffset: "-1px" }}>
              <div className="absolute inset-y-0 left-0" style={{ width: `${fill}%`, background: LEVEL_COLOR[level], opacity: 0.55 }} />
              <span className="absolute inset-0 flex items-center justify-center truncate px-1 font-mono text-[10px] text-zinc-100">{v.kind === "disk" ? v.name : v.devices.join("+")}</span>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">
        Each box is a disk group, as wide as its capacity and filled to how much it holds. Dashed boxes are single disks with no mirror.
        {pool.scan && <> Last scan: {pool.scan}.</>}
      </p>
      {pool.errorFiles.length > 0 && (
        <div className="mt-2 text-[11px] text-zinc-400">
          <a href={href({ ...target, errors: !expanded })} aria-expanded={expanded} className="cursor-pointer text-red-400">{expanded ? "▾ " : "▸ "}{pool.errorCount} file{pool.errorCount === 1 ? "" : "s"} with permanent errors</a>
          {expanded && <ul className="mt-1 space-y-0.5 break-all font-mono text-[10px] text-zinc-400">{pool.errorFiles.map((f) => <li key={f}>{f}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

function DriveRow({ d }: { d: Drive }) {
  const h = driveHealth(d);
  const s = d.smart;
  return (
    <tr className="border-t border-zinc-800/70">
      <td className="py-1.5 pr-3 font-mono text-zinc-200">{d.name}</td>
      <td className="max-w-[14rem] truncate py-1.5 pr-3 text-zinc-400" title={d.serial ? `${d.model} · ${d.serial}` : d.model}>{d.model || "—"}</td>
      <td className="whitespace-nowrap py-1.5 pr-3 text-right font-mono tabular-nums text-zinc-300">{size(d.sizeBytes)}</td>
      <td className="py-1.5 pr-3 text-zinc-500">{d.kind}</td>
      <td className={`max-w-[14rem] truncate py-1.5 pr-3 ${d.mounted ? "text-zinc-300" : "text-zinc-500"}`} title={d.use}>{d.use}</td>
      <td className="py-1.5 pr-3 text-right font-mono tabular-nums text-zinc-400">{s?.powerOnHours != null ? `${(s.powerOnHours / 8766).toFixed(1)} y` : "—"}</td>
      <td className="py-1.5 pr-3 text-right font-mono tabular-nums text-zinc-400">{s?.tempC != null ? `${s.tempC}°` : "—"}</td>
      <td className="py-1.5"><span className="flex items-center gap-1.5" style={{ color: LEVEL_COLOR[h.level === "unknown" ? "unknown" : h.level] }}><span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: "currentColor" }} /><span className={h.level === "unknown" ? "text-zinc-500" : ""}>{h.text}</span></span></td>
    </tr>
  );
}

function MachineSection({ m, onMeasure }: { m: Machine; onMeasure: (mount: string) => void }) {
  const used = (m.volumes ?? []).reduce((n, v) => n + v.usedBytes, 0), total = (m.volumes ?? []).reduce((n, v) => n + v.totalBytes, 0);
  return (
    <section className="hud-card p-4" data-testid="disks-machine" id={anchor({ kind: "machine", node: m.id || "self" })}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="hud-label neon">{m.name}</h2>
        <div className="flex items-center gap-3 text-[10px] text-zinc-500">
          {m.volumes && <span>{size(used)} used of {size(total)}</span>}
        </div>
      </div>
      {!m.volumes ? (
        <p className="mt-3 text-xs text-zinc-500" role="status">{!m.online ? "Offline. No reading." : m.loading ? "Reading disks…" : `No reading: ${m.error ?? "no answer"}`}</p>
      ) : (
        <div className="mt-3 space-y-5">
          {m.error && <p className="text-[11px] text-amber-400" role="status">Latest reading failed ({m.error}); showing the last one.</p>}
          {m.volumes.map((v) => {
            const level = volumeLevel(v);
            const volume = volumeTarget(m, v);
            return (
              <div key={`${v.filesystem}:${v.mount}`} data-testid="disks-volume">
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
                  <a id={anchor(volume)} href={routeHash("storage", storageRoute(m.id, v))} className="font-mono text-zinc-100 hover:text-sky-300 focus-visible:outline focus-visible:outline-sky-400" title="Open this volume's detail and fill trend">{v.mount}</a>
                  <span className="font-mono tabular-nums text-zinc-400"><span style={{ color: LEVEL_COLOR[level] }}>{v.percent}%</span> · {size(v.freeBytes)} free of {size(v.totalBytes)}{v.poolHealth && v.poolHealth !== "ONLINE" ? <span className="text-red-400"> · {v.poolHealth}</span> : null}</span>
                </div>
                <UsageBar volume={volume} disk={v} map={m.map} onMeasure={() => onMeasure(v.mount)} />
              </div>
            );
          })}
          {m.map?.pools.map((p) => <PoolCard node={m.id || "self"} key={p.name} pool={p} drives={m.map!.drives} />)}
          {m.map && m.map.network.length > 0 && (
            <div className="text-[11px] text-zinc-400">
              <div className="hud-label mb-1">Network mounts (another machine's disk)</div>
              {m.map.network.map((n) => <div key={n.mount} className="flex flex-wrap justify-between gap-x-3 font-mono"><span className="text-zinc-300">{n.mount} <span className="text-zinc-500">← {n.source}</span></span><span className="tabular-nums">{size(n.usedBytes)} used of {size(n.totalBytes)}</span></div>)}
            </div>
          )}
          {m.map && m.map.drives.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-[11px]" data-testid="disks-drives">
                <thead><tr className="hud-label"><th className="pb-1 pr-3 font-normal">Drive</th><th className="pb-1 pr-3 font-normal">Model</th><th className="pb-1 pr-3 text-right font-normal">Size</th><th className="pb-1 pr-3 font-normal">Type</th><th className="pb-1 pr-3 font-normal">Used for</th><th className="pb-1 pr-3 text-right font-normal">Age</th><th className="pb-1 pr-3 text-right font-normal">Temp</th><th className="pb-1 font-normal">Health</th></tr></thead>
                <tbody>{m.map.drives.map((d) => <DriveRow key={d.name} d={d} />)}</tbody>
              </table>
              {!m.map.smartReadable && <p className="mt-1 text-[10px] text-zinc-500">Drive health counters need passwordless sudo and smartctl on this machine.</p>}
            </div>
          )}
          {!m.map && <p className="text-[10px] text-zinc-500">This machine runs an older Cyberdeck: volumes only, no drives or folders yet.</p>}
        </div>
      )}
    </section>
  );
}

function FleetMap({ cells }: { cells: Cell[] }) {
  const { href, opened } = useContext(DiskLinks)!;
  const [ref, width] = useWidth<HTMLDivElement>();
  const height = width < 520 ? 360 : 300;
  const rects = useMemo(() => treemap(cells, (c) => c.disk.totalBytes, width, height), [cells, width, height]);
  return (
    <div ref={ref} className="relative w-full overflow-hidden rounded-sm bg-zinc-950/80" style={{ height }} data-testid="disks-treemap">
      {rects.map(({ item, x, y, w, h }) => {
        const level = volumeLevel(item.disk), color = LEVEL_COLOR[level];
        const volume = volumeTarget(item.machine, item.disk);
        const target = opened.get(diskKey(volume)) || volume;
        const roomy = w > 96 && h > 46, tiny = w < 44 || h < 18;
        return (
          <a key={diskKey(volume)} href={href(target)} onClick={event => {
            if (event.currentTarget.hash === location.hash && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              document.getElementById(anchor(target))?.scrollIntoView({ block: "nearest" });
            }
          }}
            title={`${item.machine.name} ${item.disk.mount}: ${size(item.disk.usedBytes)} used of ${size(item.disk.totalBytes)} (${item.disk.percent}%)`}
            aria-label={`${item.machine.name} ${item.disk.mount}, ${item.disk.percent}% full, ${size(item.disk.freeBytes)} free of ${size(item.disk.totalBytes)}`}
            className="absolute overflow-hidden text-left focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
            style={{ left: x + 1, top: y + 1, width: Math.max(0, w - 2), height: Math.max(0, h - 2), background: `color-mix(in srgb, ${color} 9%, #0b0d14)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 45%, transparent)` }}>
            <span className="absolute inset-x-0 bottom-0" style={{ height: `${item.disk.percent}%`, background: `color-mix(in srgb, ${color} 38%, transparent)` }} />
            {!tiny && (
              <span className="relative block p-1.5 leading-tight">
                <span className="block truncate text-[11px] text-zinc-100">{item.machine.name}</span>
                <span className="block truncate font-mono text-[10px] text-zinc-400">{item.disk.mount}</span>
                {roomy && <span className="mt-1 block font-mono text-[10px] tabular-nums text-zinc-300">{size(item.disk.usedBytes)} / {size(item.disk.totalBytes)}</span>}
              </span>
            )}
          </a>
        );
      })}
      {width > 0 && !rects.length && <p className="p-4 text-xs text-zinc-500">No volumes reported yet.</p>}
    </div>
  );
}

export function Disks({ params, onLocked }: { params: URLSearchParams; onLocked: () => void }) {
  const { fleet, error: fleetError, refresh: refreshFleet } = useFleet();
  const selection = readDiskSelection(params);
  const { focus } = selection;
  const container = useRef<HTMLDivElement>(null);
  const maps = useFleetQuery<DiskMap>("/api/disks/map", { intervalMs: 30_000, timeoutMs: 45_000, onLocked });
  // every node answers this one, whatever build it runs: the volumes of a node that has no map yet
  const plain = useFleetQuery<{ at: number; disks: DiskInfo[] }>("/api/disks", { intervalMs: 60_000, onLocked });

  const machines: Machine[] = maps.targets.map((t) => {
    const a = maps.results.find((r) => r.node.id === t.id), b = plain.results.find((r) => r.node.id === t.id);
    const data = a?.data;
    const map = data && [data.volumes, data.pools, data.drives, data.breakdowns, data.network].every(Array.isArray) ? data : null;
    const volumes = (map?.volumes ?? (Array.isArray(b?.data?.disks) ? b.data.disks : null))?.filter(worthShowing) ?? null;
    return { id: t.id, name: t.name, online: t.online, map, volumes, mapError: a?.error ?? null, denied: a?.status === 401 || a?.status === 403, error: map ? a?.error ?? null : volumes ? b?.error ?? null : a?.error ?? b?.error ?? null, loading: !!(a?.loading || b?.loading) || (!a && !b) };
  });
  const cells: Cell[] = machines.flatMap((m) => (m.volumes ?? []).map((disk) => ({ machine: m, disk })));
  const all: Finding[] = machines.flatMap((m) => (m.volumes ? findings(m.name, m.volumes, m.map) : []));
  const rank = { bad: 0, warn: 1, info: 2 } as const;
  all.sort((a, b) => rank[a.level] - rank[b.level]);
  const total = cells.reduce((n, c) => n + c.disk.totalBytes, 0), used = cells.reduce((n, c) => n + c.disk.usedBytes, 0), free = cells.reduce((n, c) => n + c.disk.freeBytes, 0);
  const bad = all.filter((f) => f.level === "bad").length, warn = all.filter((f) => f.level === "warn").length;
  const silent = machines.filter((m) => !m.volumes);
  const drives = machines.flatMap((m) => m.map?.drives ?? []);

  const measure = async (m: Machine, mount: string) => {
    try { await apiOn(m.id, `/api/disks/map?fresh=1&mount=${encodeURIComponent(mount)}`); } catch {}
    maps.refresh();
  };
  const items = [...selection.open, ...(focus ? [focus] : [])];
  const opened = new Map(items.map(item => [diskKey(item), item]));
  const href = (target: DiskTarget) => routeHash("disks", diskParams(selectDisk(selection, target)));
  const issues = items.map(target => ({ target, status: selectionStatus(target, machines, !!fleet, fleetError) })).filter(item => item.status);
  const issue = selection.invalid ? "Invalid disk link" : issues.find(item => item.target === focus)?.status;
  const machineName = (item: DiskTarget) => machines.find(m => (m.id || "self") === item.node)?.name || item.node;
  const label = (item: DiskTarget) => [item.kind === "volume" ? item.folder || item.mount : item.kind === "pool" ? item.pool : "", machineName(item)].filter(Boolean).join(" · ");
  useRouteTitle([issue, !issue && focus?.kind === "pool" && focus.errors && "Error files", focus && label(focus), "Disks"].filter(Boolean).join(" · "));
  const focusId = focus && (issue ? "unavailable-" : "") + anchor(focus);
  useEffect(() => {
    if (focusId) document.getElementById(focusId)?.scrollIntoView({ block: "nearest" });
    else container.current?.scrollTo(0, 0);
  }, [focusId]);

  return (
    <DiskLinks.Provider value={{ opened, href }}>
    <div ref={container} className="h-full overflow-auto" data-testid="disks-view">
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <h1 className="neon text-lg font-semibold uppercase tracking-[0.15em]">Disks</h1>
            <p className="mt-0.5 text-xs text-zinc-500">Every volume on every machine: how full, what fills it, and the drives underneath.</p>
          </div>
          {(selection.invalid || items.length > 0) && <a href="#/disks" className="ml-auto text-xs text-sky-300">All disks</a>}
          <button type="button" className="min-h-8 shrink-0 rounded-sm border border-zinc-700 px-3 text-[11px] text-zinc-300 hover:border-sky-400 hover:text-sky-300" onClick={() => { void refreshFleet(); maps.refresh(); plain.refresh(); }}>Refresh</button>
        </div>

        {selection.invalid && <p role="status" className="text-xs text-amber-400">Invalid disk link</p>}
        {issues.map(({ target, status }) => <p key={diskKey(target)} id={"unavailable-" + anchor(target)} role="status" className="text-xs text-amber-400">{status} · {label(target)}</p>)}
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <Stat label="Capacity" value={size(total)} sub={`${cells.length} volumes · ${machines.filter((m) => m.volumes).length} machines`} />
          <Stat label="Used" value={size(used)} sub={total ? `${Math.round((used / total) * 100)}% of the fleet` : undefined} />
          <Stat label="Free" value={size(free)} />
          <Stat label="Needs attention" value={String(bad + warn)} tone={bad ? HUD.red : warn ? HUD.amber : HUD.green} sub={`${bad} urgent · ${warn} to watch`} />
          <Stat label="Drives" value={drives.length ? String(drives.length) : "—"} sub={drives.length ? `${drives.filter((d) => driveHealth(d).level === "bad").length} failing` : "no drive readings yet"} />
        </div>

        <section className="hud-card p-4" aria-label="Fleet map">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <div className="hud-label neon">Fleet map</div>
            <div className="flex flex-wrap items-center gap-3 text-[10px] text-zinc-500">
              <span>Area is capacity, fill is how full.</span>
              {(["ok", "warn", "bad"] as const).map((l) => <span key={l} className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-[2px]" style={{ background: LEVEL_COLOR[l] }} />{l === "ok" ? "room" : l === "warn" ? "over 80%" : "over 90% or failing"}</span>)}
            </div>
          </div>
          <FleetMap cells={cells} />
          {silent.length > 0 && <p className="mt-2 text-[10px] text-zinc-500">Not on the map: {silent.map((m) => `${m.name} (${!m.online ? "offline" : m.loading ? "reading" : "no answer"})`).join(", ")}.</p>}
        </section>

        <section className={`hud-card p-4 ${bad ? "hud-red" : ""}`} aria-label="Needs attention" data-testid="disks-findings">
          <div className="hud-label neon mb-2">Needs attention</div>
          {all.length === 0 ? <p className="text-xs text-zinc-500">{cells.length ? "Nothing. Every volume has room and every drive reads healthy." : "Waiting for the first readings…"}</p> : (
            <ul className="space-y-1.5 text-xs">
              {all.map((f, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="inline-block h-1.5 w-1.5 shrink-0 translate-y-[-1px] rounded-full" style={{ background: LEVEL_COLOR[f.level] }} />
                  <span className="text-zinc-100">{f.machine}</span>
                  <span className="font-mono text-zinc-400">{f.subject}</span>
                  <span className="min-w-0 flex-1 basis-64 text-zinc-300">{f.text}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {machines.map((m) => <MachineSection key={m.id} m={m} onMeasure={(mount) => measure(m, mount)} />)}
      </div>
    </div>
    </DiskLinks.Provider>
  );
}
