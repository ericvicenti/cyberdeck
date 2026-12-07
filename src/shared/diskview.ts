// Pure rules of the Disks view (shared by the UI and its tests): the treemap layout, what a
// machine's picture means ("findings"), and how a volume's folders become the segments of a bar.
import type { DiskInfo } from "../daemon/api/dashboard";
import type { Breakdown, DiskMap, Drive, FolderSize } from "../daemon/drives";

/** What a drive's SMART counters mean: "bad" when sectors are pending/unreadable or the verdict failed, "warn" when sectors were remapped or it is very old. */
export function driveHealth(d: Pick<Drive, "smart" | "poolState" | "kind">): { level: "ok" | "warn" | "bad" | "unknown"; text: string } {
  const s = d.smart;
  const sectors = [s?.pending ? `${s.pending} pending` : "", s?.uncorrectable ? `${s.uncorrectable} unreadable` : ""].filter(Boolean).join(", ");
  if (d.poolState && d.poolState !== "ONLINE") return { level: "bad", text: `pool reports ${d.poolState}${sectors ? `, ${sectors} sectors` : ""}` };
  if (!s) return { level: "unknown", text: "SMART not read" };
  if (s.passed === false) return { level: "bad", text: "SMART failed" };
  if ((s.pending ?? 0) > 0 || (s.uncorrectable ?? 0) > 0) return { level: "bad", text: `${sectors} sectors` };
  if ((s.reallocated ?? 0) > 0) return { level: "warn", text: `${s.reallocated} remapped sectors` };
  if ((s.wearPercent ?? 0) >= 80) return { level: "warn", text: `${s.wearPercent}% of life used` };
  if (d.kind === "hdd" && (s.powerOnHours ?? 0) >= 50_000) return { level: "warn", text: `${(s.powerOnHours! / 8766).toFixed(1)} years spinning` };
  return { level: "ok", text: "healthy" };
}

export type Rect<T> = { item: T; x: number; y: number; w: number; h: number };

/** Squarified treemap (Bruls et al.): areas proportional to `value`, cells as square as they can be. Items of no value get no cell. */
export function treemap<T>(items: T[], value: (t: T) => number, width: number, height: number): Rect<T>[] {
  const rows = items.map((item) => ({ item, v: Math.max(0, value(item)) })).filter((r) => r.v > 0).sort((a, b) => b.v - a.v);
  const total = rows.reduce((n, r) => n + r.v, 0);
  if (!total || width <= 0 || height <= 0) return [];
  const scale = (width * height) / total;
  const out: Rect<T>[] = [];
  let x = 0, y = 0, w = width, h = height, i = 0;
  const worst = (areas: number[], side: number) => {
    const sum = areas.reduce((a, b) => a + b, 0), max = Math.max(...areas), min = Math.min(...areas);
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };
  while (i < rows.length) {
    const side = Math.min(w, h);
    const row: number[] = [rows[i].v * scale];
    let j = i + 1;
    while (j < rows.length && worst([...row, rows[j].v * scale], side) <= worst(row, side)) row.push(rows[j++].v * scale);
    const sum = row.reduce((a, b) => a + b, 0), thick = sum / side;
    let offset = 0;
    row.forEach((area, k) => {
      const len = area / thick;
      out.push(w >= h ? { item: rows[i + k].item, x, y: y + offset, w: thick, h: len } : { item: rows[i + k].item, x: x + offset, y, w: len, h: thick });
      offset += len;
    });
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    i = j;
  }
  return out;
}

export type Level = "bad" | "warn" | "info";
export type Finding = { level: Level; machine: string; subject: string; text: string };

const GB = 1024 ** 3;
const gb = (n: number) => (n >= 1024 * GB ? `${(n / (1024 * GB)).toFixed(1)} TB` : `${Math.round(n / GB)} GB`);

/** A volume's severity: a failing pool beats fullness; nearly full is 90% or under 10 GB free. */
export function volumeLevel(d: DiskInfo): "bad" | "warn" | "ok" {
  if (d.poolHealth && d.poolHealth !== "ONLINE") return "bad";
  if (d.percent >= 90 || d.freeBytes < 10 * GB) return "bad";
  if (d.percent >= 80 || (d.trend?.daysLeft != null && d.trend.daysLeft <= 14)) return "warn";
  return "ok";
}

/** What deserves attention on one machine, worst first. Works with volumes alone (an older node) or the whole map. */
export function findings(machine: string, volumes: DiskInfo[], map?: Pick<DiskMap, "drives" | "pools"> | null): Finding[] {
  const out: Finding[] = [];
  for (const p of map?.pools ?? []) {
    if (p.health !== "ONLINE") out.push({ level: "bad", machine, subject: `pool ${p.name}`, text: `Pool is ${p.health}${p.errorCount ? `, ${p.errorCount} file${p.errorCount === 1 ? "" : "s"} with permanent errors` : ""}` });
    else if (p.errorCount) out.push({ level: "bad", machine, subject: `pool ${p.name}`, text: `${p.errorCount} file${p.errorCount === 1 ? "" : "s"} with permanent errors` });
    const single = p.vdevs.filter((v) => v.kind === "disk");
    if (single.length) {
      const held = single.reduce((n, v) => n + v.allocBytes, 0);
      out.push({ level: p.vdevs.length > 1 || p.allocBytes > 0 ? "warn" : "info", machine, subject: `pool ${p.name}`, text: `${single.length} of ${p.vdevs.length} disk groups have no mirror (${gb(held)} on them): losing any one of ${single.map((v) => v.name).join(", ")} loses the whole pool` });
    }
  }
  for (const d of map?.drives ?? []) {
    const h = driveHealth(d);
    const label = `${d.name} ${d.model}`.trim();
    if (h.level === "bad" || h.level === "warn") out.push({ level: h.level, machine, subject: label, text: `${h.text} (${d.use})` });
    if (!d.mounted && d.sizeBytes >= 100 * GB) out.push({ level: "info", machine, subject: label, text: `${gb(d.sizeBytes)} drive attached but ${d.use}` });
  }
  for (const v of volumes) {
    const full = v.percent >= 90 || v.freeBytes < 10 * GB;
    if (full) out.push({ level: "bad", machine, subject: v.mount, text: `${v.percent}% full, ${gb(v.freeBytes)} free of ${gb(v.totalBytes)}` });
    else if (v.trend?.daysLeft != null && v.trend.daysLeft <= 14) out.push({ level: "warn", machine, subject: v.mount, text: `Filling: full in about ${Math.max(1, Math.ceil(v.trend.daysLeft))} days at ${gb(v.trend.lossPerDay)} a day` });
    else if (v.percent >= 80) out.push({ level: "warn", machine, subject: v.mount, text: `${v.percent}% full, ${gb(v.freeBytes)} free` });
  }
  const rank = { bad: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Boot and EFI partitions say nothing about headroom: the view leaves out volumes smaller than this. */
export const MIN_VOLUME_BYTES = 4 * GB;
export const worthShowing = (d: Pick<DiskInfo, "totalBytes">) => d.totalBytes >= MIN_VOLUME_BYTES;

export type Segment = { key: string; label: string; bytes: number; kind: "folder" | "other" | "free" };

/** A volume as parts of its capacity: its biggest folders, the used space the walk did not attribute ("other"), and what is free. */
export function segments(d: Pick<DiskInfo, "usedBytes" | "freeBytes">, b: Pick<Breakdown, "entries"> | null | undefined, max = 7): Segment[] {
  const shown = (b?.entries ?? []).slice(0, max);
  // a folder measured after the volume was read can exceed what df called used: never let the parts overrun the whole
  let room = d.usedBytes;
  const parts: Segment[] = [];
  for (const e of shown) {
    const bytes = Math.min(e.bytes, room);
    if (bytes <= 0) break;
    parts.push({ key: e.path, label: e.path, bytes, kind: "folder" });
    room -= bytes;
  }
  if (room > 0) parts.push({ key: "other", label: shown.length ? "everything else" : "used", bytes: room, kind: "other" });
  if (d.freeBytes > 0) parts.push({ key: "free", label: "free", bytes: d.freeBytes, kind: "free" });
  return parts;
}

/** The folders a walk of one volume found in another's breakdown too, by name and near-equal size: probable copies. */
export function probableCopies(a: FolderSize[], b: FolderSize[], tolerance = 0.02): { name: string; bytes: number }[] {
  const name = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const other = new Map(b.map((e) => [name(e.path), e.bytes]));
  return a.filter((e) => { const o = other.get(name(e.path)); return o !== undefined && Math.abs(o - e.bytes) <= Math.max(e.bytes, o) * tolerance; }).map((e) => ({ name: name(e.path), bytes: e.bytes }));
}

export type { Drive };
