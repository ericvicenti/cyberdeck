import { test, expect } from "bun:test";
import { parseDu, parseLsblk, parseMacStorage, parseNetworkDf, parseSmart, parseZpoolList, parseZpoolStatus } from "../src/daemon/drives";
import { macVolumeMounts } from "../src/daemon/api/dashboard";
import { driveHealth, worthShowing, findings, probableCopies, segments, treemap, volumeLevel } from "../src/shared/diskview";

const GB = 1024 ** 3;
// iris, 2026-12-07 (trimmed): six single-disk groups, two mirrors
const ZLIST = [
  "ambience\t43911745634304\t8535020893696\t35376724740608\t-\t-\t0\t19\t1.00\tDEGRADED\t-",
  "\tsdj\t3000583061504\t2822099820544\t167197417472\t-\t-\t3\t94\t-\tDEGRADED",
  "\tsdi\t3000583061504\t2864047120384\t125250117632\t-\t-\t4\t95\t-\tONLINE",
  "\tmirror-4\t1992864825344\t402898768384\t1589966056960\t-\t-\t0\t20\t-\tONLINE",
  "\tsdm\t2000389406720\t-\t-\t-\t-\t-\t-\t-\tONLINE",
  "\tsdo\t2000389406720\t-\t-\t-\t-\t-\t-\t-\tONLINE",
  "\tsdf\t14000509157376\t590271995904\t13394141519872\t-\t-\t0\t4\t-\tONLINE",
  "temprebuild\t7988639170560\t7843638136832\t145001033728\t-\t-\t3\t98\t1.00\tONLINE\t-",
  "\tsdh\t8001553432576\t7843638136832\t145001033728\t-\t-\t3\t98\t-\tONLINE",
].join("\n");
const ZSTATUS = `  pool: ambience
 state: DEGRADED
status: One or more devices has experienced an error resulting in data
	corruption.  Applications may be affected.
  scan: scrub repaired 5.25M in 08:21:28 with 3 errors on Sat Feb 21 00:35:07 2026
config:

	NAME        STATE     READ WRITE CKSUM
	ambience    DEGRADED     0     0     0
	  sdj       DEGRADED     0     0     0  too many errors
	  sdi       ONLINE       0     0     0
	  mirror-4  ONLINE       0     0     0
	    sdm     ONLINE       0     0     0
	    sdo     ONLINE       0     0     0

errors: Permanent errors have been detected in the following files:

        /media/ambience/aaa/Aliens 1986.mkv
        /media/ambience/RVData/IMG_2351.MOV

  pool: temprebuild
 state: ONLINE
  scan: scrub repaired 0B in 14:16:56 with 0 errors on Sun Nov  8 14:40:58 2026
config:

	NAME         STATE     READ WRITE CKSUM
	temprebuild  ONLINE       0     0     0
	  sdh        ONLINE       0     0     0

errors: No known data errors
`;

test("zpool list: single disks and mirrors become disk groups, and redundancy is the weakest group's", () => {
  const [ambience, temp] = parseZpoolList(ZLIST);
  expect(ambience.vdevs.map((v) => [v.name, v.kind, v.devices])).toEqual([["sdj", "disk", ["sdj"]], ["sdi", "disk", ["sdi"]], ["mirror-4", "mirror", ["sdm", "sdo"]], ["sdf", "disk", ["sdf"]]]);
  expect(ambience).toMatchObject({ health: "DEGRADED", redundancy: "partial", sizeBytes: 43911745634304 });
  expect(ambience.vdevs[0]).toMatchObject({ state: "DEGRADED", allocBytes: 2822099820544 });
  expect(temp).toMatchObject({ name: "temprebuild", redundancy: "none", health: "ONLINE" });
  expect(parseZpoolList("")).toEqual([]);
});

test("zpool status: device states, the scan line and the damaged files per pool", () => {
  const s = parseZpoolStatus(ZSTATUS);
  expect(s.get("ambience")!.states.get("sdj")).toBe("DEGRADED");
  expect(s.get("ambience")!.states.get("sdo")).toBe("ONLINE");
  expect(s.get("ambience")!.scan).toContain("with 3 errors on Sat Feb 21");
  expect(s.get("ambience")!.errorFiles).toEqual(["/media/ambience/aaa/Aliens 1986.mkv", "/media/ambience/RVData/IMG_2351.MOV"]);
  expect(s.get("ambience")!.errorCount).toBe(2);
  expect(s.get("temprebuild")).toMatchObject({ errorCount: 0, errorFiles: [] });
  // without root the file list is withheld and only the count is printed
  expect(parseZpoolStatus("  pool: a\n state: ONLINE\nerrors: 3 data errors, use '-v' for a list\n").get("a")!.errorCount).toBe(3);
});

test("SMART: a drive that passes its own verdict with pending sectors is failing", () => {
  const ata = parseSmart({ smart_status: { passed: true }, power_on_time: { hours: 56046 }, temperature: { current: 27 }, ata_smart_attributes: { table: [{ id: 5, raw: { value: 3 } }, { id: 197, raw: { value: 206 } }, { id: 198, raw: { value: 0 } }] } });
  expect(ata).toEqual({ passed: true, powerOnHours: 56046, tempC: 27, reallocated: 3, pending: 206, uncorrectable: 0 });
  expect(driveHealth({ smart: ata, kind: "hdd" })).toEqual({ level: "bad", text: "206 pending sectors" });
  const nvme = parseSmart({ smart_status: { passed: true }, nvme_smart_health_information_log: { percentage_used: 9, media_errors: 0, power_on_hours: 2045, temperature: 33 } });
  expect(nvme).toEqual({ passed: true, powerOnHours: 2045, tempC: 33, uncorrectable: 0, wearPercent: 9 });
  expect(driveHealth({ smart: nvme, kind: "ssd" }).level).toBe("ok");
  expect(driveHealth({ smart: { passed: true, powerOnHours: 56323 }, kind: "hdd" })).toMatchObject({ level: "warn", text: "6.4 years spinning" });
  expect(driveHealth({ smart: { passed: true, reallocated: 65 }, kind: "ssd" }).level).toBe("warn");
  expect(driveHealth({ smart: null, kind: "hdd" }).level).toBe("unknown");
  expect(driveHealth({ smart: { passed: true }, kind: "hdd", poolState: "DEGRADED" }).level).toBe("bad");
  expect(driveHealth({ smart: ata, kind: "hdd", poolState: "DEGRADED" }).text).toBe("pool reports DEGRADED, 206 pending sectors");
  expect(worthShowing({ totalBytes: GB })).toBe(false);
  expect(parseSmart({})).toBeNull();
});

test("lsblk: physical drives only, each with what it holds", () => {
  const pools = parseZpoolList(ZLIST);
  const drives = parseLsblk({ blockdevices: [
    { name: "loop0", size: 4096, type: "loop" },
    { name: "sda", size: 256e9, type: "disk", model: "ADATA SU800", serial: "X1", rota: false, children: [{ name: "sda1", type: "part", fstype: "ext4", mountpoint: "/" }] },
    { name: "sdd", size: 1000e9, type: "disk", model: "WDC WD1002FAEX ", serial: "X2", rota: true, children: [{ name: "sdd1", type: "part", fstype: "ext4", mountpoint: null }, { name: "sdd6", type: "part", fstype: "swap", mountpoint: null }] },
    { name: "sdj", size: 3000e9, type: "disk", model: "WDC WD30EZRX", serial: "X3", rota: true, children: [{ name: "sdj1", type: "part", fstype: "zfs_member" }, { name: "sdj9", type: "part" }] },
  ] }, pools, new Map([["sdj", "DEGRADED"]]));
  expect(drives.map((d) => d.name)).toEqual(["sda", "sdd", "sdj"]);
  expect(drives[0]).toMatchObject({ use: "/", kind: "ssd", mounted: true });
  expect(drives[1]).toMatchObject({ use: "not mounted (ext4, swap)", kind: "hdd", mounted: false, model: "WDC WD1002FAEX" });
  expect(drives[2]).toMatchObject({ use: "pool ambience", pool: "ambience", poolState: "DEGRADED", mounted: true });
});

test("macOS: one drive per physical device; external volumes are found under /Volumes", () => {
  const phys = { device_name: "APPLE SSD AP1024R", medium_type: "ssd", smart_status: "Verified" };
  const drives = parseMacStorage({ SPStorageDataType: [
    { mount_point: "/System/Volumes/Data", size_in_bytes: 994e9, physical_drive: phys },
    { mount_point: "/", size_in_bytes: 994e9, physical_drive: phys },
    { mount_point: "/Volumes/Pocket4", size_in_bytes: 4000e9, physical_drive: { device_name: "Extreme SSD", medium_type: "ssd" } },
  ] });
  expect(drives).toHaveLength(2);
  expect(drives[0]).toMatchObject({ use: "/", smart: { passed: true }, kind: "ssd" });
  expect(drives[1]).toMatchObject({ name: "Extreme SSD", use: "/Volumes/Pocket4", smart: null });
  const df = "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1s1 971298980 13433616 46622220 23% /\n/dev/disk3s3 971298980 1940276 46622220 4% /Volumes/Recovery\n/dev/disk9s1 3906000000 2000000000 1906000000 52% /Volumes/Pocket 4\n/dev/disk5s1 18124800 17586672 491796 98% /private/var/run/com.apple.security.cryptexd/mnt/x\n";
  expect(macVolumeMounts(df)).toEqual(["/Volumes/Pocket 4"]);
});

test("network mounts are another machine's disk and are listed apart", () => {
  expect(parseNetworkDf("Filesystem 1024-blocks Used Available Capacity Mounted on\n10.255.0.3:/sentinel-old 23000000000 18000000000 4800000000 79% /mnt/sentinel\n/dev/sda1 100 50 50 50% /\n"))
    .toEqual([{ source: "10.255.0.3:/sentinel-old", mount: "/mnt/sentinel", totalBytes: 23000000000 * 1024, usedBytes: 18000000000 * 1024, freeBytes: 4800000000 * 1024 }]);
});

test("du: folders as a tree; a killed walk keeps what it finished; a one-child folder is skipped over", () => {
  const kb = (g: number) => String(g * 1024 * 1024);
  const full = [`${kb(30)}\t/data/Movies/HD/2019`, `${kb(40)}\t/data/Movies/HD`, `${kb(2)}\t/data/Movies/small`, `${kb(50)}\t/data/Movies`, `${kb(0.2)}\t/data/tiny`, `${kb(9)}\t/data/My Files`, `${kb(60)}\t/data`].join("\n");
  expect(parseDu(full, "/data")).toEqual([
    { path: "/data/Movies", bytes: 50 * GB, children: [{ path: "/data/Movies/HD", bytes: 40 * GB, children: [{ path: "/data/Movies/HD/2019", bytes: 30 * GB, children: [] }] }, { path: "/data/Movies/small", bytes: 2 * GB, children: [] }] },
    { path: "/data/My Files", bytes: 9 * GB, children: [] },
  ]);
  // killed before /data/Movies finished: its total is the children seen so far
  expect(parseDu(`${kb(40)}\t/data/Movies/HD\n${kb(3)}\t/data/Movies/b\n`, "/data")).toEqual([{ path: "/data/Movies", bytes: 43 * GB, children: [{ path: "/data/Movies/HD", bytes: 40 * GB, children: [] }, { path: "/data/Movies/b", bytes: 3 * GB, children: [] }] }]);
  // /home is all /home/eric: show /home/eric and what is in it
  expect(parseDu([`${kb(82)}\t/home/eric/.chia`, `${kb(17)}\t/home/eric/.flax`, `${kb(135)}\t/home/eric`, `${kb(136)}\t/home`, `${kb(5)}\t/var/lib`, `${kb(6)}\t/var`, `${kb(170)}\t/`].join("\n"), "/")).toEqual([
    { path: "/home/eric", bytes: 135 * GB, children: [{ path: "/home/eric/.chia", bytes: 82 * GB, children: [] }, { path: "/home/eric/.flax", bytes: 17 * GB, children: [] }] },
    { path: "/var", bytes: 6 * GB, children: [{ path: "/var/lib", bytes: 5 * GB, children: [] }] },
  ]);
});

const disk = { filesystem: "/dev/sda1", mount: "/", totalBytes: 100 * GB, usedBytes: 60 * GB, freeBytes: 40 * GB, percent: 60, paths: ["/"] };

test("treemap: areas are proportional to capacity and fill the map without overlap", () => {
  const rects = treemap([{ n: "a", v: 40 }, { n: "b", v: 7 }, { n: "c", v: 5 }, { n: "d", v: 1 }, { n: "zero", v: 0 }], (x) => x.v, 800, 300);
  expect(rects.map((r) => r.item.n)).toEqual(["a", "b", "c", "d"]);
  const area = (n: string) => { const r = rects.find((x) => x.item.n === n)!; return r.w * r.h; };
  expect(area("a") / area("d")).toBeCloseTo(40, 5);
  expect(rects.reduce((n, r) => n + r.w * r.h, 0)).toBeCloseTo(800 * 300, 3);
  for (const r of rects) { expect(r.x).toBeGreaterThanOrEqual(-1e-6); expect(r.x + r.w).toBeLessThanOrEqual(800 + 1e-6); expect(r.y + r.h).toBeLessThanOrEqual(300 + 1e-6); }
  for (const a of rects) for (const b of rects) if (a !== b) expect(a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6 || a.y + a.h <= b.y + 1e-6 || b.y + b.h <= a.y + 1e-6).toBe(true);
  expect(treemap([], () => 1, 100, 100)).toEqual([]);
});

test("segments never add up to more than the volume", () => {
  const parts = segments(disk, { entries: [{ path: "/home", bytes: 45 * GB, children: [] }, { path: "/var", bytes: 30 * GB, children: [] }] });
  expect(parts).toEqual([{ key: "/home", label: "/home", bytes: 45 * GB, kind: "folder" }, { key: "/var", label: "/var", bytes: 15 * GB, kind: "folder" }, { key: "free", label: "free", bytes: 40 * GB, kind: "free" }]);
  expect(segments(disk, null).map((p) => [p.label, p.bytes])).toEqual([["used", 60 * GB], ["free", 40 * GB]]);
  expect(segments(disk, { entries: [{ path: "/home", bytes: 20 * GB, children: [] }] })[1]).toMatchObject({ label: "everything else", bytes: 40 * GB });
});

test("findings: a degraded unmirrored pool and a failing drive outrank a full volume's warning", () => {
  const pools = parseZpoolList(ZLIST);
  pools[0].errorCount = 3;
  const drives = parseLsblk({ blockdevices: [{ name: "sdj", size: 3000e9, type: "disk", model: "WD30", rota: true }, { name: "sdd", size: 1000e9, type: "disk", model: "WD10", rota: true, children: [{ name: "sdd1", type: "part", fstype: "ext4" }] }] }, pools);
  drives[0].smart = { passed: true, pending: 206, reallocated: 3 };
  drives[1].smart = { passed: true };
  const f = findings("iris", [{ ...disk, percent: 83 }, { ...disk, mount: "/t", percent: 100, freeBytes: 7 * GB }], { pools, drives });
  expect(f[0]).toMatchObject({ level: "bad", subject: "pool ambience", text: "Pool is DEGRADED, 3 files with permanent errors" });
  expect(f.filter((x) => x.level === "bad").map((x) => x.subject)).toEqual(["pool ambience", "sdj WD30", "/t"]);
  expect(f.find((x) => x.text.includes("no mirror"))).toMatchObject({ level: "warn", text: expect.stringContaining("3 of 4 disk groups have no mirror") });
  expect(f.find((x) => x.subject === "sdd WD10")).toMatchObject({ level: "info", text: expect.stringContaining("not mounted (ext4)") });
  expect(f.at(-1)!.level).toBe("info");
  // an older node: volumes only
  expect(findings("yacht", [disk])).toEqual([]);
  expect(volumeLevel({ ...disk, poolHealth: "DEGRADED" })).toBe("bad");
  expect(volumeLevel({ ...disk, percent: 85 })).toBe("warn");
});

test("probable copies: same folder name and size within 2% on two volumes", () => {
  const a = [{ path: "/a/Movies", bytes: 100 * GB, children: [] }, { path: "/a/Code", bytes: 10 * GB, children: [] }];
  const b = [{ path: "/b/Movies", bytes: 101 * GB, children: [] }, { path: "/b/Code", bytes: 4 * GB, children: [] }];
  expect(probableCopies(a, b)).toEqual([{ name: "Movies", bytes: 100 * GB }]);
});

import { Database } from "bun:sqlite";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { breakdowns, walkHold, walkStale, walksDone } from "../src/daemon/drives";
import { startTestServer, tmpHomeDir } from "./helpers";

test("a volume's folders are measured in the background and kept; a second ask reuses them", async () => {
  process.env.CYBERDECK_DRIVES_SUDO = "0";
  const { dir, cleanup } = tmpHomeDir("walk");
  try {
    mkdirSync(join(dir, "a", "b"), { recursive: true });
    writeFileSync(join(dir, "a", "b", "blob"), "x".repeat(300_000));
    const db = new Database(":memory:");
    const vol = { mount: dir, totalBytes: 100 * GB };
    expect(breakdowns(db, [vol], { measure: false })[0].state).toBe("ready");
    expect(breakdowns(db, [vol])).toEqual([{ mount: dir, measuredAt: null, state: "measuring", partial: false, entries: [] }]);
    await walksDone();
    const [again] = breakdowns(db, [vol]);
    expect(again).toMatchObject({ state: "ready", partial: false, entries: [] }); // nothing over 1 GB in the fixture
    expect(again.measuredAt).toBeGreaterThan(0);
    expect(breakdowns(db, [vol], { fresh: true })[0].state).toBe("measuring");
    await walksDone();
    // a volume on a pool that is not healthy is walked only when that volume is asked for by name
    const sick = { ...vol, poolHealth: "DEGRADED" };
    db.run("DELETE FROM volume_walks");
    expect(breakdowns(db, [sick])[0]).toMatchObject({ state: "ready", hold: "pool is DEGRADED", measuredAt: null });
    expect(breakdowns(db, [sick], { fresh: true })[0].state).toBe("ready");
    expect(breakdowns(db, [sick], { fresh: dir })[0].state).toBe("measuring");
    await walksDone();
    expect(walkHold({ totalBytes: GB })).toBe("too small to measure");
    // an hour-long walk is good for 50 hours, a quick one for a day
    expect(walkStale(30 * 3600_000, 3600_000)).toBe(false);
    expect(walkStale(30 * 3600_000, 60_000)).toBe(true);
  } finally { cleanup(); }
});

test("GET /api/disks/map answers with this machine's volumes, drives, pools and stored folders", async () => {
  process.env.CYBERDECK_DRIVES_SUDO = "0";
  const srv = startTestServer();
  try {
    const res = await srv.api("/api/disks/map?measure=0");
    expect(res.status).toBe(200);
    const map = await res.json();
    expect(map.volumes.length).toBeGreaterThan(0);
    expect(map.volumes[0]).toMatchObject({ mount: "/" });
    expect(Array.isArray(map.drives) && Array.isArray(map.pools) && Array.isArray(map.network)).toBe(true);
    expect(map.breakdowns.map((b: { mount: string; state: string }) => [b.mount, b.state])).toContainEqual(["/", "ready"]);
    expect((await fetch(`${srv.base}/api/disks/map`)).status).toBe(401);
  } finally { srv.stop(); }
});
