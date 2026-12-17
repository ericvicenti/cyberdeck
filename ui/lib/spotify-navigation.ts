import { routeHash } from "./route-hash";

/** The listening room is Afterglow's music half: `#/applications?app=afterglow&tab=music…`. There is no
 *  standalone Spotify view; `#/spotify` links are rewritten to this by the router. */
export const MUSIC_VIEW = "applications";
export const MUSIC_APP = "afterglow";
export const MUSIC_TAB = "music";
export function isMusicRoute(view: string, params: URLSearchParams): boolean {
  return view === MUSIC_VIEW && params.get("app") === MUSIC_APP && params.get("tab") === MUSIC_TAB;
}
/** The player's own params (shelf, id, q, …) pinned under Afterglow's music tab. */
export function musicParams(params: URLSearchParams | Record<string, string> = {}): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set("app", MUSIC_APP);
  next.set("tab", MUSIC_TAB);
  next.delete("route");
  next.sort();
  return next;
}
export const musicHash = (params: URLSearchParams | Record<string, string> = {}): string => routeHash(MUSIC_VIEW, musicParams(params));

export const SPOTIFY_COLLECTIONS = [
  "home",
  "liked",
  "albums",
  "artists",
  "recent",
  "queue",
  "history",
  "search",
] as const;
export const SPOTIFY_ENTITIES = ["artist", "album", "playlist"] as const;

export type SpotifyShelf =
  | (typeof SPOTIFY_COLLECTIONS)[number]
  | (typeof SPOTIFY_ENTITIES)[number];

export type MusicSection = "archive" | "connection";
export type PlaylistDialog = "add" | "new" | "rename";

export type SpotifyLocation = {
  shelf: SpotifyShelf;
  id: string;
  query: string;
  page: number;
  immersive: boolean;
  radio: boolean;
  recording: string;
  dialog?: PlaylistDialog;
  trackId?: string;
  playlistPage?: number;
  listPage: number;
  sections: MusicSection[];
};

/** Parse and canonicalize only the URL state owned by the listening room. */
export function spotifyLocation(params: URLSearchParams): {
  location: SpotifyLocation;
  canonical: URLSearchParams;
} {
  const canonical = musicParams();
  const node = params.get("node");
  if (node && node !== "self") canonical.set("node", node);
  const rawShelf = params.get("shelf") || "home";
  const shelf = [...SPOTIFY_COLLECTIONS, ...SPOTIFY_ENTITIES].includes(
    rawShelf as SpotifyShelf,
  )
    ? (rawShelf as SpotifyShelf)
    : "home";
  const entity = SPOTIFY_ENTITIES.includes(shelf as (typeof SPOTIFY_ENTITIES)[number]);
  const id = entity ? (params.get("id") || "").trim() : "";
  const query = shelf === "search" ? (params.get("q") || "").trim() : "";
  const rawPage = Number(params.get("page") || "1");
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const immersive = params.get("immersive") === "1";
  const resolvedShelf: SpotifyShelf = (entity && !id) || (shelf === "search" && !query) ? "home" : shelf;
  const radio = resolvedShelf === "search" && params.get("radio") === "1";

  const rawListPage = Number(params.get("list-page") || "1");
  const listPage = Number.isSafeInteger(rawListPage) && rawListPage > 1 ? rawListPage : 1;
  if (listPage > 1) canonical.set("list-page", String(listPage));
  const sections = (["archive","connection"] as const).filter(section => params.getAll("section").includes(section));
  for (const section of sections) canonical.append("section",section);
  const rawDialog = params.get("dialog");
  const track = params.get("track") || "";
  const dialog = rawDialog === "new" || (rawDialog === "rename" && resolvedShelf === "playlist") ||
    (rawDialog === "add" && /^[A-Za-z0-9]{1,64}$/.test(track)) ? rawDialog : undefined;
  const trackId = dialog === "add" ? track : undefined;
  const choicePage = Number(params.get("playlist-page") || "1");
  const playlistPage = dialog === "add" && Number.isSafeInteger(choicePage) && choicePage > 1 && Number.isSafeInteger((choicePage - 1) * 50) ? choicePage : undefined;
  if (dialog) canonical.set("dialog", dialog);
  if (trackId) canonical.set("track", trackId);
  if (playlistPage) canonical.set("playlist-page", String(playlistPage));
  const rawRecording = (params.get("recording") || "").trim();
  const recording = !dialog && resolvedShelf === "history" && rawRecording.length <= 512 && !/[\u0000-\u001f]/.test(rawRecording) ? rawRecording : "";
  if (recording) canonical.set("recording", recording);
  if (resolvedShelf !== "home") canonical.set("shelf", resolvedShelf);
  if (id && resolvedShelf === shelf) canonical.set("id", id);
  if (query && resolvedShelf === "search") canonical.set("q", query);
  if (page > 1 && resolvedShelf !== "home") canonical.set("page", String(page));
  if (immersive && !dialog) canonical.set("immersive", "1");
  if (radio) canonical.set("radio", "1");
  canonical.sort();

  return {
    location: {
      shelf: resolvedShelf,
      id: resolvedShelf === shelf ? id : "",
      query: resolvedShelf === "search" ? query : "",
      page: resolvedShelf === "home" ? 1 : page,
      immersive: immersive && !dialog,
      radio,
      recording, dialog, trackId, playlistPage, listPage, sections,
    },
    canonical,
  };
}

export function spotifyRouteParams(
  current: URLSearchParams,
  next: Pick<SpotifyLocation, "shelf"> &
    Partial<Omit<SpotifyLocation, "shelf">>,
) {
  const params = new URLSearchParams(current);
  for (const key of ["shelf", "id", "q", "page", "immersive", "radio", "recording", "dialog", "track", "playlist-page"])
    params.delete(key);
  if (next.sections) {
    params.delete("section");
    for (const section of next.sections) params.append("section",section);
  }
  if (next.listPage !== undefined) {
    params.delete("list-page");
    if (next.listPage > 1) params.set("list-page",String(next.listPage));
  }
  if (next.shelf !== "home") params.set("shelf", next.shelf);
  if (next.id) params.set("id", next.id);
  if (next.dialog) params.set("dialog", next.dialog);
  if (next.dialog === "add" && next.trackId) params.set("track", next.trackId);
  if (next.dialog === "add" && (next.playlistPage || 1) > 1) params.set("playlist-page", String(next.playlistPage));
  if (next.recording && next.shelf === "history") params.set("recording", next.recording);
  if (next.query) params.set("q", next.query.trim());
  if ((next.page || 1) > 1) params.set("page", String(next.page));
  if (next.immersive) params.set("immersive", "1");
  if (next.radio && next.shelf === "search") params.set("radio", "1");
  params.sort();
  return params;
}
