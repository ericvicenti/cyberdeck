import { routeHash } from "./route-hash";
import { isMusicRoute, spotifyLocation, MUSIC_APP } from "./spotify-navigation";
import { diskParams, readDiskSelection } from "./disk-navigation";
import { originalControls } from "./original-pdf";
import { useEffect } from "react";
import { editorMedia } from "./editor-file";

export { routeHash };

/** The fragment is the view's source of truth, including which paired node a machine-bound
 * view uses (`node`). Missing node means the serving machine, never a preference from another
 * tab or a page-wide selection: links state their own machine, and navigating between views
 * never carries one along. */
export interface Route { view: string; params: URLSearchParams }
export const VIEW_NAMES: Record<string, string> = {
  desktop: "Desktop", seed: "Seed", fleet: "Home", decisions: "Decisions", controls: "Controls", applications: "Applications",
  desk: "Desk", storage: "Storage", disks: "Disks", projects: "Projects", agents: "Agents", services: "Services", data: "Data",
  files: "Files", edit: "Editor", term: "Sessions", cmux: "cmux", cloud: "Cloud", remote: "Screen remote",
};

const primaryFilters = new Map<string, string[]>([
  ["storage", ["node", "filesystem", "mount"]], ["controls", []], ["seed", ["node", "r"]], ["desk", ["tab"]], ["fleet", ["networkFrom", "networkTo"]],
  ["agents", ["run", "task", "log", "follow", "handoff", "project", "q", "host", "tool", "page"]],
  ["projects", ["p", "q", "page"]], ["services", ["host", "svc", "type"]], ["data", ["node", "root", "q", "page"]],
]);

export const transcriptKeys = ["panel", "run-page", "step", "plan-run", "plan-ref", "event", "tool", "full", "attachment", "workflow-error", "thinking", "detail", "handoff", "trigger-context", "inline-calls", "inline-detail", "inline-tool", "inline-error"];

function canonicalizeSessionParams(params: URLSearchParams) {
  const session = params.get("session");
  const cwd = params.get("cwd");
  const adding = params.get("new") === "1" || !!cwd && !session;
  for (const key of new Set(params.keys())) {
    if (session?.startsWith("seed-") && transcriptKeys.includes(key)) continue;
    const value = params.get(key);
    if (value && ["session", "node", "filter", "new", "cwd", "target"].includes(key)) params.set(key, value);
    else params.delete(key);
  }
  if (params.get("filter") === "*") params.delete("filter");
  if (params.get("node") === "self" && (session || adding)) params.delete("node");
  // An unselected node=self link still means the local machine's newest session.
  if (!adding || cwd && !session) params.delete("new");
  if (!adding) params.delete("cwd");
  const target = params.get("target");
  if (!adding || (target === "self" ? "" : target) === (params.get("node") || "")) params.delete("target");
}

/** Each expanded queue card has a stable id. A copied link may open several cards. */
export function decisionParams(items: string[], adding: boolean) {
  const params = new URLSearchParams();
  for (const id of [...new Set(items.filter(Boolean))].sort()) params.append("item", id);
  if (adding) params.set("panel", "add");
  return params;
}

export function readRoute(hash = location.hash): Route {
  const h = hash.replace(/^#\/?/, ""), separator = h.indexOf("?");
  let view = (separator < 0 ? h : h.slice(0, separator)).replace(/\/$/, "") || "fleet";
  const params = new URLSearchParams(separator < 0 ? "" : h.slice(separator + 1));
  // The standalone Spotify view is gone: music is Afterglow's music tab.
  if (view === "spotify") { view = "applications"; params.set("app", "afterglow"); params.set("tab", "music"); params.delete("playlists"); }
  // Normalize legacy links without creating another history entry.
  if (view === "services" && params.has("service")) {
    if (!params.has("svc")) params.set("svc", params.get("service")!);
    params.delete("service");
  }
  if (view === "services" && !params.get("svc")) params.delete("type");
  // Resolve the tab before a retained player reads the link. A film route
  // belongs to the iframe, while Music has its own repeatable disclosures.
  if (isMusicRoute(view, params)) return { view, params: spotifyLocation(params).canonical };
  if (view === "applications" && params.get("app") === MUSIC_APP) {
    const films = new URLSearchParams({ app: MUSIC_APP });
    const node = params.get("node"), route = params.get("route");
    if (node && node !== "self") films.set("node", node);
    if (route) films.set("route", route);
    return { view, params: films };
  }
  if (view === "applications" && !params.get("app")) {
    for (const key of new Set(params.keys())) {
      const value = params.get(key);
      if (key === "node" && value && value !== "self" || key === "panel" && value === "connect") params.set(key, value!);
      else params.delete(key);
    }
  }
  if (view === "applications" && params.get("app") && params.get("panel") === "connect") params.delete("panel");
  if (view === "applications" && params.get("app") === "steam") {
    params.set("app", "vimm"); params.set("tab", "steam");
  }
  if (view === "projects" && params.get("p") !== "_repos") {
    params.delete("page");
    params.delete("q");
  }
  if (view === "agents") {
    if (!["reviewer.log", "result.md"].includes(params.get("log") || "")) params.delete("log");
    if (!["cc", "cx", "cloud"].includes(params.get("tool") || "")) params.delete("tool");
    if (params.get("handoff") !== "1") params.delete("handoff");
    if (params.get("follow") !== "0") params.delete("follow");
  }
  if ((view === "data" || view === "projects" || view === "agents") && params.has("page")) {
    const value = params.get("page")!;
    const page = Number(value);
    if (/^\d+$/.test(value) && Number.isSafeInteger(page) && page > 1) params.set("page", String(page));
    else params.delete("page");
  }
  // These views have a closed set of singleton filters. Preserve the first
  // value that their controls actually display, including Data's local alias.
  const filters = primaryFilters.get(view);
  if (filters) {
    for (const key of new Set(params.keys())) {
      const first = params.get(key);
      if (filters.includes(key) && first) params.set(key, first);
      else params.delete(key);
    }
  }
  if (view === "storage" && !params.has("node")) params.set("node", "self");
  if (view === "seed" && params.get("node") === "self") params.delete("node");
  if (view === "desk" && !["agents", "services"].includes(params.get("tab") || "")) params.delete("tab");
  if (view === "term") canonicalizeSessionParams(params);
  if (view === "disks") return { view, params: diskParams(readDiskSelection(params)) };
  if (view === "decisions") return { view, params: decisionParams(params.getAll("item"), params.get("panel") === "add") };
  if (view === "cloud") {
    const first = new URLSearchParams(params);
    for (const key of [...params.keys()]) params.delete(key);
    for (const key of ["node","profile","url","q","conversation","provider","page"]) {
      const value = first.get(key);
      if (!value || key === "node" && value === "self" || key === "profile" && value === "chatgpt" || key === "provider" && (!first.get("conversation") || value === "chatgpt")) continue;
      if (key === "page" && (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 2)) continue;
      params.set(key, value);
    }
  }
  if (view === "cmux") {
    const { surface, node, panel, target, scrollback } = Object.fromEntries(
      ["surface", "node", "panel", "target", "scrollback"].map(key => [key, params.get(key)]));
    for (const key of [...params.keys()]) params.delete(key);
    if (surface) params.set("surface", surface);
    if (node && (node !== "self" || !surface)) params.set("node", node);
    if (scrollback === "1") params.set("scrollback", "1");
    if (panel === "new") {
      params.set("panel", "new");
      params.set("target", target || node || "self");
    }
  }
  if (view === "edit") {
    const path = params.get("path") || "";
    const media = editorMedia(path);
    const finding = !!path && !media && params.get("panel") === "find";
    const controls = media === "pdf" && params.get("original") === "1" ? originalControls(params) : [];
    const allowed = new Set(["path", "node", ...(media === "pdf" ? ["original", "page", "zoom", "rotate"] :
      media === "audio" || media === "video" ? ["repeat", "shuffle"] :
      finding ? ["panel", "q", "case", "regex", "word", "match"] : path && !media ? ["anchor"] : [])]);
    for (const key of new Set(params.keys())) {
      const first = params.get(key);
      if (allowed.has(key) && first) params.set(key, first);
      else params.delete(key);
    }
    for (const [key, value] of controls) params.set(key, value);
    if (params.get("node") === "self") params.delete("node");
    for (const flag of ["case", "regex", "word", "repeat", "shuffle"]) if (params.get(flag) !== "1") params.delete(flag);
    const match = params.get("match");
    if (match && params.has("q") && /^\d+$/.test(match) && Number.isSafeInteger(Number(match))) params.set("match", String(Number(match)));
    else params.delete("match");
  }
  if (view === "files") canonicalizeFileParams(params);
  if (view === "remote" || view === "desktop") {
    const mode = params.get("mode"), node = params.get("node");
    for (const key of [...params.keys()]) params.delete(key);
    if (view === "remote" && mode === "scroll") params.set("mode", mode);
    if (node && node !== "self") params.set("node", node);
  }
  if (!params.get("node")) params.delete("node");
  return { view, params };
}

const fileName = (name: string) => !!name && name !== "." && name !== ".." && !name.includes("/") && !name.includes("\0");

/** Tree paths name a branch of the Home (~) or filesystem (/) sidebar. A
 * deep link implies its ancestors, so it can restore from a single leaf. */
export function fileTreeContains(parent: string, path: string) {
  return parent === path || path.startsWith(parent === "/" ? "/" : parent + "/");
}

function canonicalizeFileParams(params: URLSearchParams) {
  const supported = ["selected", "tree", "home-tree", "hidden", "sort", "order", "deep", "q", "path", "info", "node", "permissions", "create"];
  for (const key of new Set(params.keys())) if (!supported.includes(key)) params.delete(key);
  const selected = [...new Set(params.getAll("selected").filter(fileName))].sort();
  const tree = [...new Set(params.getAll("tree").filter(path =>
    path === "/" || (path.startsWith("~/") || path.startsWith("/")) &&
      path.slice(path.startsWith("~/") ? 2 : 1).split("/").every(fileName)))].sort();
  params.delete("selected");
  params.delete("tree");
  const deep = params.get("deep") === "1" && !!params.get("q");
  if (!deep) for (const name of selected) params.append("selected", name);
  const parents = new Set<string>();
  for (const path of tree) {
    for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
      if (i !== 0 || path.length > 1) parents.add(path.slice(0, i) || "/");
    }
  }
  for (const path of tree) if (!parents.has(path)) params.append("tree", path);
  if (params.get("home-tree") !== "closed" || tree.some(path => path.startsWith("~/"))) params.delete("home-tree");
  else params.set("home-tree", "closed");
  for (const [key, allowed] of [["hidden", ["1"]], ["sort", ["size", "mtime"]], ["order", ["desc"]], ["deep", deep ? ["1"] : []]] as const) {
    const value = params.get(key);
    if (value && (allowed as readonly string[]).includes(value)) params.set(key, value);
    else params.delete(key);
  }
  for (const key of ["q", "path", "info", "node"]) {
    const value = params.get(key);
    if (value && (key !== "node" || value !== "self")) params.set(key, value);
    else params.delete(key);
  }
  const permissions = params.get("permissions"), create = params.get("create");
  if (!params.has("info") && permissions && fileName(permissions)) params.set("permissions", permissions);
  else params.delete("permissions");
  if (!params.has("info") && !params.has("permissions") && (create === "file" || create === "folder")) params.set("create", create);
  else params.delete("create");
}

export function serviceHash(row: { host: string; service: string; type: string }) {
  return routeHash("services", { host: row.host, svc: row.service, type: row.type });
}

// Older web views cannot inspect the previous NavigationHistoryEntry. Mark
// the boundary once, including native fragment links. Store no URL or token.
let parsedDashboard = false;
export function parseHash(): Route {
  const route = readRoute();
  const canonical = routeHash(route.view, route.params);
  const mark = !("navigation" in window) && typeof history.state?.cyberdeckBack !== "boolean";
  if (mark || location.hash !== canonical) {
    history.replaceState(mark ? { ...history.state, cyberdeckBack: parsedDashboard } : history.state, "", canonical);
  }
  parsedDashboard = true;
  return route;
}

export function writeRoute(view: string, params: URLSearchParams | Record<string, string>, mode: "push" | "replace" = "push") {
  const route = readRoute(routeHash(view, params)), hash = routeHash(route.view, route.params);
  if (location.hash === hash) return;
  if (mode === "replace") history.replaceState(history.state, "", hash);
  else history.pushState(null, "", hash);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function navigate(view: string, params: Record<string, string | undefined> = {}, mode: "push" | "replace" = "push") {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) q.set(key, value);
  writeRoute(view, q, mode);
}

// Node names for titles and labels, learnt from /api/fleet/nodes (ui/lib/fleet.ts). Pure data, no DOM.
const nodeNames = new Map<string, string>();
export function rememberNodeNames(nodes: { id: string; name: string }[]) {
  for (const n of nodes) nodeNames.set(n.id, n.name);
}
/** The display name of a node id ("" = this machine); the id itself until the fleet list has been read. */
export const nodeName = (id: string): string => (id === "self" ? nodeNames.get("") ?? "this machine" : nodeNames.get(id) ?? (id || nodeNames.get("") || "this machine"));

let editing: { element: Element | null; hash: string } | undefined;
let watchingEdits = false;
/** Merge against the actual location, so rapid events never reuse stale React props.
 * `edit` makes one history entry for an input edit, then replaces successive
 * keystrokes until focus or navigation changes. Back restores the prior search. */
export function updateParams(values: Record<string, string | null>, mode: "push" | "replace" | "edit" = "push") {
  const { view, params } = readRoute();
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === "") params.delete(key); else params.set(key, value);
  }
  if (mode === "edit") {
    if (!watchingEdits) {
      document.addEventListener("focusout", () => { editing = undefined; });
      window.addEventListener("hashchange", () => { editing = undefined; });
      watchingEdits = true;
    }
    const replace = editing?.element === document.activeElement && editing?.hash === location.hash;
    writeRoute(view, params, replace ? "replace" : "push");
    editing = { element: document.activeElement, hash: location.hash };
  } else {
    editing = undefined;
    writeRoute(view, params, mode);
  }
}

export function routeTitle(route = readRoute()): string {
  const p = route.params;
  let title = Object.hasOwn(VIEW_NAMES, route.view) ? VIEW_NAMES[route.view] : "Page not found";
  const detail = route.view === "storage" ? p.get("mount")
    : route.view === "files" || route.view === "edit" ? p.get("path")
    : route.view === "projects" ? p.get("p")
    : route.view === "services" ? [p.get("host"), p.get("svc"), p.get("type")].filter(Boolean).join(" / ")
    : route.view === "term" ? p.get("session")
    : route.view === "cmux" ? p.get("surface")
    : route.view === "agents" ? p.get("run") || p.get("task")
    : route.view === "cloud" ? p.get("conversation") || p.get("profile") : null;
  if (route.view === "remote" && p.get("mode") === "scroll") title = "Scroll mode · Screen remote";
  if (detail) title = `${detail} · ${title}`;
  if (route.view === "applications" && p.get("app")) {
    title = p.get("app") === "vimm" ? `${p.get("tab") === "steam" ? "PC games · " : ""}The Vault`
      : p.get("app") === "afterglow" ? (p.get("tab") === "music" ? `${p.get("id") || p.get("shelf") ? `${p.get("id") || p.get("shelf")} · ` : ""}Music · Afterglow` : "Afterglow")
      : `${p.get("app")} · Applications`;
  }
  if (p.get("q")) title = `${p.get("q")} · ${title}`;
  if (p.get("node")) title += ` · ${nodeName(p.get("node")!)}`;
  return `${title.replace(/[\u0000-\u001f]/g, " ").slice(0, 350)} · Cyberdeck`;
}

// Dynamic titles belong to an exact route. An old async response/cleanup cannot
// overwrite the title after Back, a node switch, or leaving an embedded app.
let titleClaim: { owner: object; hash: string; title: string } | undefined;
export function refreshRouteTitle(locked = false, notFound = false) {
  document.title = locked ? "Locked · Cyberdeck" : notFound ? "Page not found · Cyberdeck" : titleClaim?.hash === location.hash ? titleClaim.title : routeTitle();
}
export function claimRouteTitle(title: string, hash = location.hash): () => void {
  const owner = {};
  if (hash === location.hash) {
    titleClaim = { owner, hash, title: `${title.replace(/[\u0000-\u001f]/g, " ").slice(0, 350)} · Cyberdeck` };
    refreshRouteTitle();
  }
  return () => { if (titleClaim?.owner === owner) { titleClaim = undefined; refreshRouteTitle(); } };
}
export function useRouteTitle(title: string | undefined) {
  const hash = location.hash;
  useEffect(() => title ? claimRouteTitle(title, hash) : undefined, [title, hash]);
}
