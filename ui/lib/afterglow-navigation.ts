// The dashboard carries Afterglow's internal route, not the child's host,
// presentation settings or optional human-readable title slug.
export const DEFAULT_ROUTE = "discover";
const tabs = new Map([["films", "Films"], ["shows", "Shows"], ["music", "Music"], ["downloads", "Downloads"]]);

function withQuery(path: string, params: URLSearchParams) {
  return params.size ? path + "?" + params : path;
}

export function cleanRoute(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 4096 || /[\u0000-\u001f]/.test(value)) return null;
  const fragment = new URL("about:blank");
  fragment.hash = value.replace(/^#\/?/, "") || DEFAULT_ROUTE;
  let route = fragment.hash.slice(1);
  const at = route.indexOf("?");
  if (at !== -1) {
    const path = route.slice(0, at);
    const query = new URLSearchParams(route.slice(at + 1));
    if (path === "library") {
      const tab = query.get("tab") || "";
      const search = query.get("q"), page = query.get("page") || "";
      const next = new URLSearchParams();
      if (tabs.has(tab)) next.set("tab", tab);
      if (search && tab !== "downloads") next.set("q", search);
      if ((tab === "films" || tab === "shows") && /^\d+$/.test(page) && Number.isSafeInteger(+page) && +page > 1) {
        next.set("page", String(+page));
      }
      const person = query.get("person"), role = query.get("role");
      if (person) next.set("person", person);
      if (person && role) next.set("role", role);
      route = withQuery(path, next);
    } else if (query.has("cyberdeck") || query.has("tv")) {
      query.delete("cyberdeck");
      query.delete("tv");
      route = withQuery(path, query);
    }
  }
  return route.length <= 4096 ? route : null;
}

// A broken old watch route can otherwise be interpreted as a slug for
// *file zero* by the path-based child. Never send it to a running player.
export function invalidPlayback(route: string) {
  const path = route.split("?", 1)[0];
  if (path !== "watch" && !path.startsWith("watch/")) return false;
  const match = /^watch\/(?:[a-f0-9]{8,40}|\d{1,7})\/(\d+)$/i.exec(path);
  return !match || !Number.isSafeInteger(Number(match[1]));
}

// Fragment clients echo the request verbatim. Path clients serialize the
// query with URLSearchParams and shorten a full file ID to exactly ten hex
// digits. Never accept an arbitrary prefix or a different file/playlist.
export function pathAcknowledgement(request: string) {
  const at = request.indexOf("?");
  const path = at < 0 ? request : request.slice(0, at);
  const watch = /^watch\/([a-f0-9]{8,40})\/(\d+)$/i.exec(path);
  const id = watch?.[1].toLowerCase();
  const normalized = id && watch ? `watch/${id.length === 40 ? id.slice(0, 10) : id}/${watch[2]}` : path;
  return at < 0 ? normalized : withQuery(normalized, new URLSearchParams(request.slice(at + 1)));
}

function libraryParams(route: string) {
  if (route === "library") return new URLSearchParams();
  return route.startsWith("library?") ? new URLSearchParams(route.slice("library?".length)) : null;
}

// The child's filter replaces its own URL on each input event. The first
// keystroke in the parent should still let Back restore the preceding page.
export function libraryFilterChanged(previous: string, next: string) {
  const before = libraryParams(previous), after = libraryParams(next);
  return before && after && before.get("tab") === after.get("tab") && before.get("q") !== after.get("q");
}

export function libraryTitle(route: string, reported: string | null) {
  const query = route.indexOf("?");
  if (query < 0) return reported;
  const params = new URLSearchParams(route.slice(query + 1));
  if (params.has("person")) return reported;
  const path = route.slice(0, query);
  if (path.startsWith("library/show/") && reported?.endsWith(" · Afterglow") && reported !== "Show unavailable · Afterglow") {
    const season = params.get("season");
    if (season && /^\d+$/.test(season)) {
      const label = season === "0" ? "Specials" : "Season " + season;
      return reported.replace(/ · Afterglow$/, " · " + label + " · Afterglow");
    }
  }
  if (path !== "library") return reported;
  const fields = [tabs.get(params.get("tab") || "")];
  if (params.has("q")) fields.push("Search: " + params.get("q"));
  if (params.has("page")) fields.push("Page " + params.get("page"));
  return [...fields, "Library", "Afterglow"].filter(Boolean).join(" · ");
}
