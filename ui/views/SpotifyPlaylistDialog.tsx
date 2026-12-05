import { useEffect, useRef, useState } from "react";
import { useRouteTitle } from "../lib/navigation";
import {
  spotifyApi,
  SpotifyApiError,
  type SpotifyPage,
  type SpotifyPlaylist,
  type SpotifyTrack,
} from "../lib/spotify";
import type { SpotifyLocation } from "../lib/spotify-navigation";

type Props = {
  view: SpotifyLocation;
  connected: boolean;
  account: string;
  onClose: () => void;
  onNew: () => void;
  onPage: (page: number) => void;
  onSaved: (message: string, created?: string) => void;
};
type Details = {
  name?: string;
  uri?: string;
  choices?: SpotifyPlaylist[];
  more?: boolean;
};
const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9]{1,64}$/.test(id);
const editable = (playlist: SpotifyPlaylist, account: string) =>
  playlist.owner?.id === account || playlist.collaborative === true;

async function readDetails(
  view: SpotifyLocation,
  active: () => boolean,
): Promise<Details> {
  const who = await spotifyApi<{ id: string }>("/me");
  if (!who?.id)
    throw new Error("Spotify did not return the signed-in account.");
  if (!active() || view.dialog === "new") return {};
  if (view.dialog === "rename") {
    const playlist = await spotifyApi<SpotifyPlaylist>(
      `/playlists/${encodeURIComponent(view.id)}`,
    );
    if (playlist?.id !== view.id || typeof playlist.name !== "string")
      throw new Error("Spotify returned a different playlist.");
    if (!editable(playlist, who.id))
      throw new SpotifyApiError(
        "This account cannot rename the selected playlist.",
        403,
      );
    return { name: playlist.name };
  }
  const page = view.playlistPage || 1;
  const [track, playlists] = await Promise.all([
    spotifyApi<SpotifyTrack>(`/tracks/${encodeURIComponent(view.trackId!)}`),
    spotifyApi<SpotifyPage<SpotifyPlaylist | null>>(
      `/me/playlists?limit=50&offset=${(page - 1) * 50}`,
    ),
  ]);
  if (
    track?.id !== view.trackId ||
    track.uri !== "spotify:track:" + track.id ||
    typeof track.name !== "string"
  )
    throw new Error("Spotify returned a different track.");
  if (
    !Array.isArray(playlists?.items) ||
    playlists.items.some(
      (item) => item && (!validId(item.id) || typeof item.name !== "string"),
    )
  )
    throw new Error("Spotify returned an invalid playlist page.");
  if (page > 1 && !playlists.items.length)
    throw new SpotifyApiError(
      "This playlist page is no longer available.",
      404,
    );
  return {
    name: track.name,
    uri: track.uri,
    choices: playlists.items.filter(
      (p): p is SpotifyPlaylist => !!p && editable(p, who.id),
    ),
    more: !!playlists.next,
  };
}

function failureTitle(reason: unknown) {
  const status = reason instanceof SpotifyApiError ? reason.status : 0;
  if (status === 401 || status === 403) return "Playlist access denied";
  if (status === 404) return "Music content not found";
  if (status === 429) return "Music rate limited";
  return "Playlist dialog unavailable";
}

function PlaylistName({
  initial,
  busy,
  onSave,
}: {
  initial: string;
  busy: boolean;
  onSave: (name: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && draft.trim()) onSave(draft.trim());
      }}
    >
      <label htmlFor="music-playlist-name">Playlist name</label>
      <input
        id="music-playlist-name"
        autoFocus
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <button
        className="music-button music-primary"
        disabled={busy || !draft.trim()}
      >
        Save playlist
      </button>
    </form>
  );
}

export function SpotifyPlaylistDialog({
  view,
  connected,
  account,
  onClose,
  onNew,
  onPage,
  onSaved,
}: Props) {
  const owner = JSON.stringify([
    account,
    view.dialog,
    view.trackId,
    view.id,
    view.playlistPage,
  ]);
  const hash = location.hash;
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{
    owner: string;
    data?: Details;
    error?: string;
    title?: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState("");
  const visit = useRef(0);
  useEffect(() => {
    const generation = ++visit.current;
    const active = () => generation === visit.current && location.hash === hash;
    if (connected) {
      setResult(undefined);
      void readDetails(view, active)
        .then((data) => {
          if (active()) setResult({ owner, data });
        })
        .catch((error) => {
          if (active())
            setResult({
              owner,
              title: failureTitle(error),
              error: error instanceof Error ? error.message : "Read failed.",
            });
        });
    }
    return () => {
      visit.current++;
    };
  }, [connected, owner, hash, attempt]);
  const current = result?.owner === owner ? result : undefined;
  const data = current?.data;
  const label =
    view.dialog === "add"
      ? "Add to playlist"
      : view.dialog === "new"
        ? "New playlist"
        : "Rename playlist";
  const page = view.playlistPage || 1;
  const title = !connected
    ? "Spotify connection required"
    : current?.title ||
      (!data
        ? "Loading playlist dialog"
        : [label, data.name, page > 1 && "Page " + page]
            .filter(Boolean)
            .join(" · "));
  useRouteTitle(title + " · Music · Afterglow");
  async function save(
    change: () => Promise<{ message: string; created?: string }>,
  ) {
    if (busy || !data) return;
    const generation = visit.current;
    const active = () => generation === visit.current && location.hash === hash;
    setBusy(true);
    setWriteError("");
    try {
      const updated = await change();
      if (active()) onSaved(updated.message, updated.created);
    } catch (reason) {
      if (active())
        setWriteError(
          reason instanceof Error
            ? reason.message
            : "Could not save this change.",
        );
    } finally {
      if (active()) setBusy(false);
    }
  }
  if (!connected)
    return (
      <section aria-label={label} className="music-alert">
        <strong>{label}</strong> · Connect Spotify to open this dialog.{" "}
        <button onClick={onClose}>Close</button>
      </section>
    );
  return (
    <div
      className="music-modal"
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <div>
        <button
          className="music-modal-close"
          aria-label="Close dialog"
          onClick={onClose}
        >
          ×
        </button>
        <h2>{label}</h2>
        {current?.error ? (
          <div role="alert">
            {current.error}{" "}
            <button
              className="music-button"
              onClick={() => retry((n) => n + 1)}
            >
              Retry
            </button>
          </div>
        ) : !data ? (
          <p role="status">Loading…</p>
        ) : view.dialog === "add" ? (
          <>
            <p>{data.name}</p>
            {data.choices?.map((choice) => (
              <button
                className="music-button"
                key={choice.id}
                disabled={busy}
                onClick={() =>
                  void save(async () => {
                    await spotifyApi(
                      `/playlists/${encodeURIComponent(choice.id)}/items`,
                      "POST",
                      { uris: [data.uri] },
                    );
                    return { message: `Added to ${choice.name}` };
                  })
                }
              >
                {choice.name}
              </button>
            ))}
            {!data.choices?.length && (
              <p>No editable playlists on this page.</p>
            )}
            {page > 1 && (
              <button className="music-button" onClick={() => onPage(page - 1)}>
                Previous playlists
              </button>
            )}
            {data.more && (
              <button className="music-button" onClick={() => onPage(page + 1)}>
                More playlists
              </button>
            )}
            <button className="music-button" onClick={onNew}>
              Create a playlist
            </button>
          </>
        ) : (
          <PlaylistName
            initial={data.name || ""}
            busy={busy}
            onSave={(name) =>
              void save(async () => {
                if (view.dialog === "rename") {
                  await spotifyApi(
                    `/playlists/${encodeURIComponent(view.id)}`,
                    "PUT",
                    { name },
                  );
                  return { message: "Playlist renamed" };
                }
                const created = await spotifyApi<SpotifyPlaylist>(
                  "/me/playlists",
                  "POST",
                  { name, public: false },
                );
                if (!validId(created?.id))
                  throw new Error(
                    "Spotify did not return the new playlist ID.",
                  );
                return { message: "Playlist created", created: created.id };
              })
            }
          />
        )}
        {writeError && <p role="alert">{writeError}</p>}
      </div>
    </div>
  );
}
