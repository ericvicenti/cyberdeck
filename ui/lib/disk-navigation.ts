// The visible selection has named URL parameters. Other expanded volumes and
// pools keep their own identity, including their node, when focus moves.
export type DiskTarget =
  | { node: string; kind: "machine" }
  | { node: string; kind: "volume"; filesystem: string; mount: string; folder?: string }
  | { node: string; kind: "pool"; pool: string; errors: boolean };

export type DiskSelection = { focus?: DiskTarget; open: DiskTarget[]; invalid?: URLSearchParams };

export function diskKey(target: DiskTarget): string {
  switch (target.kind) {
    case "machine": return JSON.stringify([target.node]);
    case "volume": return JSON.stringify([target.node, target.filesystem, target.mount]);
    case "pool": return JSON.stringify([target.node, target.pool]);
  }
}

const valid = (s: unknown): s is string => typeof s === "string" && !!s && s.length <= 4096 && !/[\u0000-\u001f]/.test(s);
const path = (s: unknown): s is string => valid(s) && s.startsWith("/");

function unpack(value: string): DiskTarget | undefined {
  try {
    const tuple: unknown = JSON.parse(value);
    if (!Array.isArray(tuple) || !tuple.every(valid)) return;
    const [node, name, mount, folder] = tuple;
    if (tuple.length === 2) return { node, kind: "pool", pool: name, errors: true };
    if (tuple.length === 4 && path(mount) && path(folder)) return { node, kind: "volume", filesystem: name, mount, folder };
  } catch { /* Ignore malformed background disclosures. */ }
}

function expanded(target: DiskTarget) {
  return target.kind === "pool" && target.errors || target.kind === "volume" && !!target.folder;
}

export function readDiskSelection(params: URLSearchParams): DiskSelection {
  const node = params.get("node") || "self";
  const pool = params.get("pool"), mount = params.get("mount"), filesystem = params.get("filesystem"), folder = params.get("folder");
  const volume = params.has("mount") || params.has("filesystem") || params.has("folder");
  if (!valid(node) || (params.has("pool") && (!valid(pool) || volume)) ||
      (volume && (!path(mount) || !valid(filesystem) || (folder !== null && !path(folder))))) {
    const invalid = new URLSearchParams();
    for (const key of ["node", "pool", "filesystem", "mount", "folder"]) {
      const value = params.get(key);
      if (value !== null) invalid.set(key, value);
    }
    return { invalid, open: [] };
  }
  let focus: DiskTarget | undefined;
  if (pool) focus = { node, kind: "pool", pool, errors: params.get("panel") === "errors" };
  else if (mount && filesystem) focus = { node, kind: "volume", filesystem, mount, ...(folder ? { folder } : {}) };
  else if (params.get("node")) focus = { node, kind: "machine" };
  const open = new Map<string, DiskTarget>();
  for (const value of params.getAll("open")) {
    const target = unpack(value);
    if (target) open.set(diskKey(target), target);
  }
  if (focus) open.delete(diskKey(focus));
  return { focus, open: [...open.values()] };
}

export function diskParams({ focus, open, invalid }: DiskSelection): URLSearchParams {
  if (invalid) return new URLSearchParams(invalid);
  const params = new URLSearchParams();
  if (focus) {
    // An unqualified volume or pool is local. A machine-only link needs self explicitly.
    if (focus.node !== "self" || focus.kind === "machine") params.set("node", focus.node);
    if (focus.kind === "pool") {
      params.set("pool", focus.pool);
      if (focus.errors) params.set("panel", "errors");
    }
    if (focus.kind === "volume") {
      params.set("filesystem", focus.filesystem);
      params.set("mount", focus.mount);
      if (focus.folder) params.set("folder", focus.folder);
    }
  }
  const values: string[] = [];
  for (const item of open) {
    if (item.kind === "pool" && item.errors) values.push(JSON.stringify([item.node, item.pool]));
    if (item.kind === "volume" && item.folder) values.push(JSON.stringify([item.node, item.filesystem, item.mount, item.folder]));
  }
  for (const value of values.sort()) params.append("open", value);
  return params;
}

export function selectDisk(current: DiskSelection, target: DiskTarget): DiskSelection {
  const open = [...current.open];
  if (current.focus && expanded(current.focus)) open.push(current.focus);
  return {
    focus: target,
    open: open.filter(item => diskKey(item) !== diskKey(target)),
  };
}
