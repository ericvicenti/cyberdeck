import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { editorMedia } from "../lib/editor-file";
import { locateEditorAnchor } from "../lib/editor-anchor";
import { applyEditorFind, publishEditorFind } from "../lib/editor-find";
import { readRoute, routeHash, updateParams, useRouteTitle, nodeName } from "../lib/navigation";
import { EditorView, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { search, searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { oneDark } from "@codemirror/theme-one-dark";
import { languages } from "@codemirror/language-data";
import { api, post as postToNode, rawUrl as rawNodeUrl, readPrivateNode, nodePath, navigate, fmtBytes, ApiError } from "../lib/api";
import { SkipBackIcon, SkipFwdIcon, RepeatIcon, ShuffleIcon } from "../lib/icons";
import videojs from "video.js";
import "video.js/dist/video-js.css";

const PdfPreview = lazy(() => import("./PdfPreview"));

// Each retained document owns its original node, including delayed media events.
// Never resolve a background save, stream, or playlist against the current URL.
function editorClient(node: string) {
  return {
    scoped: (path: string) => nodePath(node, path),
    api: <T,>(path: string) => api<T>(path, { node }),
    post: <T,>(path: string, body: unknown) => postToNode<T>(path, body, node),
    rawUrl: (path: string, params: Record<string, string> = {}) => rawNodeUrl(path, params, node),
  };
}
type EditorClient = ReturnType<typeof editorClient>;

/** A document's URL selects its owner; hiding it does not discard drafts,
 * undo history or playback. Authentication unmounts the entire workspace. */
export function EditorWorkspace({ params, visible, onLocked }: {
  params: URLSearchParams; visible: boolean; onLocked: () => void;
}) {
  const documents = useRef(new Map<string, URLSearchParams>());
  const key = JSON.stringify([params.get("node") || "", params.get("path") || ""]);
  if (visible) documents.current.set(key, new URLSearchParams(params));
  return <>{[...documents.current].map(([id, ownParams]) => {
    const active = visible && id === key;
    return <div key={id} className={active ? "h-full" : "hidden"} inert={!active} aria-hidden={!active} data-editor-document={id}>
      <Editor params={ownParams} visible={active} onLocked={onLocked} />
    </div>;
  })}</>;
}

// ---------- video.js player (direct or HLS-transcoded) ----------

// mov is usually h264+aac, playable in real Chrome/Safari; the error handler
// falls back to HLS transcode when the codec turns out to be unsupported.
const NATIVE_VIDEO = new Set(["mp4", "webm", "m4v", "mov"]);
const VIDEO_MIME: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime" };

function VideoJsPlayer(props: { path: string; loop: boolean; onEnded: () => void; client: EditorClient; onError: (message: string) => void }) {
  const { api, post, scoped, rawUrl } = props.client;
  const callbacks = useRef(props);
  callbacks.current = props;
  const host = useRef<HTMLDivElement>(null);
  const playerRef = useRef<ReturnType<typeof videojs> | null>(null);
  const ext = props.path.toLowerCase().split(".").pop() ?? "";
  const [mode, setMode] = useState<"direct" | "hls">(NATIVE_VIDEO.has(ext) ? "direct" : "hls");
  const [status, setStatus] = useState<string | null>(null);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(true);

  useEffect(() => {
    api<{ ffmpeg: boolean }>(`/api/media/info?path=${encodeURIComponent(props.path)}`)
      .then((i) => setFfmpegAvailable(i.ffmpeg))
      .catch(() => {});
  }, [props.path]);

  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    // video.js manages its own DOM; give it an element React doesn't own.
    const el = document.createElement("video-js");
    el.classList.add("vjs-big-play-centered");
    el.setAttribute("playsinline", "");
    host.current.appendChild(el);
    const player = videojs(el, {
      controls: true,
      autoplay: true,
      fluid: true,
      loop: props.loop,
      playbackRates: [0.75, 1, 1.25, 1.5, 2],
    });
    playerRef.current = player;
    player.on("ended", () => callbacks.current.onEnded());
    player.on("error", () => {
      if (!disposed && (mode === "hls" || !ffmpegAvailable)) callbacks.current.onError("Media playback unavailable");
    });

    (async () => {
      try {
        if (mode === "hls") {
          setStatus("preparing stream…");
          const res = await post<{ url: string; transcoding: boolean }>("/api/media/hls/start", { path: props.path });
          if (disposed) return;
          setStatus(res.transcoding ? "transcoding in the background — seek range grows as it runs" : null);
          player.src({ src: scoped(res.url), type: "application/x-mpegURL" });
        } else {
          setStatus(null);
          player.src({ src: rawUrl("/api/fs/read", { path: props.path }), type: VIDEO_MIME[ext] ?? "video/mp4" });
          // If the browser can't decode this file, fall back to transcoding.
          player.one("error", () => {
            if (!disposed && ffmpegAvailable) setMode("hls");
          });
        }
      } catch (err) {
        if (!disposed) {
          const message = `playback failed: ${err instanceof Error ? err.message : err}`;
          setStatus(message); callbacks.current.onError(message);
        }
      }
    })();

    return () => {
      disposed = true;
      playerRef.current = null;
      player.dispose();
    };
  }, [props.path, mode]);

  useEffect(() => {
    playerRef.current?.loop(props.loop);
  }, [props.loop]);

  return (
    <div className="w-full max-w-4xl">
      <div ref={host} data-testid="videojs-host" data-vjs-player className="overflow-hidden rounded-xl shadow-2xl" />
      <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500">
        <span data-testid="video-status">{status ?? (mode === "hls" ? "HLS stream" : "direct playback")}</span>
        {ffmpegAvailable && mode === "direct" && (
          <button className="text-zinc-500 hover:text-emerald-400" onClick={() => setMode("hls")} data-testid="transcode-btn">
            Transcode (HLS)
          </button>
        )}
      </div>
    </div>
  );
}

// ---------- media player with folder playlist ----------

function MediaPlayer({ path, kind, node, visible, client, onError, params }: { params: URLSearchParams; path: string; kind: "audio" | "video"; node: string; visible: boolean; client: EditorClient; onError: (message: string) => void }) {
  const { api, rawUrl } = client;
  const name = path.split("/").pop() ?? "";
  const dir = path.slice(0, path.lastIndexOf("/")) || "~";
  const playerHost = useRef<HTMLDivElement>(null);
  const [playlist, setPlaylist] = useState<string[]>([]);
  const loop = params.get("repeat") === "1";
  const shuffle = params.get("shuffle") === "1";
  const active = () => visible && location.hash === routeHash("edit", params);

  useEffect(() => {
    api<{ entries: { name: string; type: string }[] }>(`/api/fs/list?path=${encodeURIComponent(dir)}`)
      .then((res) =>
        setPlaylist(
          res.entries
            .filter((e) => e.type === "file" && ["audio", "video"].includes(editorMedia(e.name) ?? ""))
            .map((e) => e.name)
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        )
      )
      .catch(() => setPlaylist([name]));
  }, [dir]);

  const idx = playlist.indexOf(name);
  const goto = (n: string) => {
    if (!active() || n === name) return;
    // Choosing another track replaces playback; ordinary browser navigation
    // only hides the player and must leave it running.
    playerHost.current?.querySelectorAll<HTMLMediaElement>("audio, video").forEach(player => player.pause());
    navigate("edit", { path: `${dir === "/" ? "" : dir}/${n}`, node, repeat: loop ? "1" : undefined, shuffle: shuffle ? "1" : undefined });
  };
  const step = (delta: number) => {
    if (playlist.length < 2) return;
    if (shuffle) {
      const others = playlist.filter((p) => p !== name);
      goto(others[Math.floor(Math.random() * others.length)]);
    } else {
      goto(playlist[(idx + delta + playlist.length) % playlist.length]);
    }
  };

  const toggle = (on: boolean) =>
    `rounded-lg p-2 ${on ? "bg-emerald-500/15 text-emerald-400" : "text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"}`;

  return (
    <div ref={playerHost} className="flex min-h-0 flex-1 flex-col lg:flex-row" data-testid="media-player">
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-4 sm:p-8">
        {kind === "video" ? (
          <VideoJsPlayer key={path} path={path} loop={loop} client={client} onError={onError} onEnded={() => !loop && step(1)} />
        ) : (
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 text-center shadow-2xl">
            <div className="mx-auto flex h-28 w-28 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500/25 to-sky-500/20 text-5xl">
              🎵
            </div>
            <div className="mt-4 truncate text-sm font-semibold text-zinc-100">{name}</div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {idx + 1} of {playlist.length} in {dir.split("/").pop() || "~"}
            </div>
            <audio key={path} src={rawUrl("/api/fs/read", { path })} controls autoPlay loop={loop} onError={() => onError("Media playback unavailable")} onEnded={() => !loop && step(1)} className="mt-4 w-full" />
          </div>
        )}
        <div className="flex items-center gap-1.5" data-testid="media-transport">
          <button onClick={() => step(-1)} title="Previous" className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
            <SkipBackIcon size={18} />
          </button>
          <button onClick={() => step(1)} title="Next" className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
            <SkipFwdIcon size={18} />
          </button>
          <button aria-pressed={shuffle} onClick={() => active() && updateParams({ shuffle: shuffle ? null : "1" })} title="Shuffle" className={toggle(shuffle)}>
            <ShuffleIcon size={16} />
          </button>
          <button aria-pressed={loop} onClick={() => active() && updateParams({ repeat: loop ? null : "1" })} title="Repeat one" className={toggle(loop)}>
            <RepeatIcon size={16} />
          </button>
        </div>
      </div>

      {playlist.length > 1 && (
        <aside className="max-h-48 shrink-0 overflow-auto border-t border-zinc-800 lg:max-h-none lg:w-72 lg:border-l lg:border-t-0" data-testid="media-playlist">
          <div className="px-3 py-2 text-[10px] font-medium uppercase tracking-wider text-zinc-600">
            Up next · {playlist.length} tracks
          </div>
          {playlist.map((n, i) => (
            <button
              key={n}
              onClick={() => goto(n)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] ${
                n === name ? "bg-emerald-500/10 text-emerald-300" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <span className="w-5 shrink-0 text-right font-mono text-[10px] text-zinc-600">{i + 1}</span>
              <span className="truncate">{n}</span>
              {n === name && <span className="ml-auto shrink-0 text-[9px]">▶</span>}
            </button>
          ))}
        </aside>
      )}
    </div>
  );
}

export function Editor({ params, onLocked, visible = true }: { params: URLSearchParams; onLocked: () => void; visible?: boolean }) {
  const active = useRef(visible);
  active.current = visible;
  const lock = useRef(onLocked);
  lock.current = onLocked;
  const savingRef = useRef(false);
  const node = params.get("node") || "";
  const [client] = useState(() => editorClient(node));
  const { api, post, rawUrl } = client;
  const path = params.get("path") ?? "";
  const name = path.split("/").pop() ?? "";
  const dir = path.slice(0, path.lastIndexOf("/")) || "~";
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const media = editorMedia(path);

  const [state, setState] = useState<"loading" | "text" | "binary" | "error">("loading");
  const [error, setError] = useState("");
  const [loadedPath, setLoadedPath] = useState("");
  const [readStatus, setReadStatus] = useState<number>();
  const currentPath = useRef(path);
  currentPath.current = path;
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [size, setSize] = useState(0);
  const [retry, setRetry] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const applyingFind = useRef(false);
  const [readyView, setReadyView] = useState<EditorView | null>(null);
  const [findProblem, setFindProblem] = useState("");
  const appliedMatch = useRef<{ view: EditorView; from: number; to: number } | null>(null);
  const hash = routeHash("edit", params);
  const finding = params.get("panel") === "find";

  useEffect(() => {
    if (!readyView || !visible || location.hash !== hash || view.current !== readyView) return;
    applyingFind.current = true;
    try {
      const previous = appliedMatch.current;
      const selection = readyView.state.selection.main;
      if (finding && !params.has("match") && previous?.view === readyView &&
          selection.from === previous.from && selection.to === previous.to && !selection.empty)
        readyView.dispatch({ selection: { anchor: selection.from } });
      const problem = applyEditorFind(readyView, params);
      setFindProblem(problem);
      appliedMatch.current = params.has("match") && !problem ? { view: readyView,
        from: readyView.state.selection.main.from, to: readyView.state.selection.main.to } : null;
    } finally { applyingFind.current = false; }
  }, [readyView, visible, hash]);

  const anchor = params.get("anchor");
  const [anchorResult, setAnchorResult] = useState<{ hash: string; label: string; missing: boolean }>();
  const appliedAnchor = useRef<{ view: EditorView; from: number; to: number } | undefined>(undefined);
  useEffect(() => {
    if (!visible || !readyView || location.hash !== hash) return;
    if (!anchor) {
      const previous = appliedAnchor.current;
      const selected = readyView.state.selection.main;
      if (!finding && previous?.view === readyView && selected.from === previous.from && selected.to === previous.to) {
        readyView.dispatch({ selection: { anchor: selected.from } });
      }
      appliedAnchor.current = undefined;
      return;
    }
    const match = locateEditorAnchor(readyView.state, path, anchor);
    if (match) {
      readyView.dispatch({ selection: { anchor: match.from, head: match.to }, effects: EditorView.scrollIntoView(match.from, { y: "center" }) });
      appliedAnchor.current = { view: readyView, from: match.from, to: match.to };
    } else {
      const prior = appliedAnchor.current;
      const selected = readyView.state.selection.main;
      if (prior?.view === readyView && prior.from === selected.from && prior.to === selected.to) readyView.dispatch({ selection: { anchor: selected.from } });
      appliedAnchor.current = undefined;
    }
    setAnchorResult({ hash, label: match?.label || "Document anchor not found", missing: !match });
  }, [visible, readyView, path, anchor, hash, finding]);
  useEffect(() => { if (visible) view.current?.requestMeasure(); }, [visible]);

  useEffect(() => {
    if (visible && readStatus === 401 && location.hash === hash) lock.current();
  }, [visible, readStatus, hash]);

  const errorTitle = !path ? "Choose a file · Editor" : loadedPath === path && state === "error" ? `${path} unavailable · Editor` : undefined;
  const findTitle = finding && (state === "binary" ? "Find unavailable for binary file" :
    findProblem || (params.get("q") ? `Find “${params.get("q")}”` : "Find in file"));
  const playlistTitle = [params.has("shuffle") && "Shuffle", params.has("repeat") && "Repeat one"].filter(Boolean).join(" · ");
  const anchorLabel = anchor && (anchorResult?.hash === hash ? anchorResult.label : state === "binary" ? "Anchor unavailable for binary file" : "Loading document anchor");
  const detailTitle = findTitle || playlistTitle || anchorLabel;
  const label = errorTitle || (detailTitle && `${detailTitle} · ${path} · Editor`);
  useRouteTitle(visible && label ? `${label}${node ? ` · ${nodeName(node)}` : ""}` : undefined);
  const save = useCallback(async () => {
    const editor = view.current;
    if (!editor || currentPath.current !== path || savingRef.current) return;
    savingRef.current = true;
    const current = () => currentPath.current === path && view.current === editor;
    const savedDocument = editor.state.doc;
    setSaving(true);
    try {
      await post("/api/fs/write", { path, content: savedDocument.toString() });
      if (!current()) return;
      setDirty(editor.state.doc !== savedDocument);
      setSavedAt(Date.now());
    } catch (err) {
      if (current()) setError(String(err instanceof Error ? err.message : err));
    } finally {
      savingRef.current = false;
      if (current()) setSaving(false);
    }
  }, [path]);

  useEffect(() => {
    setReadStatus(undefined); setState("loading"); setError(""); setLoadedPath(""); setDirty(false); setSavedAt(null); setSaving(false);
    if (!path) return;
    if (media) {
      setState("text"); // media handled by render below; no editor needed
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await readPrivateNode<{ content: string; size: number }>(node, `/api/fs/text?path=${encodeURIComponent(path)}`, controller.signal);
        if (!res || typeof res.content !== "string" || !Number.isFinite(res.size)) throw new Error("Invalid text response.");
        if (cancelled) return;
        setLoadedPath(path);
        setSize(res.size);
        setState("text");
        const lang = languages.find((l) => l.extensions.includes(ext) || l.filename?.test(name));
        const langSupport = lang ? await lang.load() : [];
        if (cancelled || !host.current) return;
        view.current?.destroy();
        view.current = new EditorView({
          parent: host.current,
          state: EditorState.create({
            doc: res.content,
            extensions: [
              lineNumbers(),
              history(),
              bracketMatching(),
              indentOnInput(),
              highlightActiveLine(),
              syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
              oneDark,
              langCompartment.current.of(langSupport),
              search({ top: true }),
              highlightSelectionMatches(),
              keymap.of([
                { key: "Mod-s", run: () => { save(); return true; } },
                indentWithTab,
                ...searchKeymap,
                ...defaultKeymap,
                ...historyKeymap,
              ]),
              EditorView.updateListener.of((u) => {
                if (u.docChanged) setDirty(true);
                if (applyingFind.current || !active.current) return;
                const route = readRoute();
                if (route.view === "edit" && route.params.get("path") === path && (route.params.get("node") || "") === node)
                  publishEditorFind(u, route.params);
              }),
              EditorView.theme({
                "&": { height: "100%", fontSize: "13px" },
                ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" },
              }),
            ],
          }),
        });
        setReadyView(view.current);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError) setReadStatus(err.status);
        setLoadedPath(path);
        if (err instanceof ApiError && err.status === 415) setState("binary");
        else {
          setState("error");
          setError(String(err instanceof Error ? err.message : err));
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      view.current?.destroy();
      view.current = null;
    };
  }, [path, retry]);

  const mediaError = (message: string) => { setLoadedPath(path); setState("error"); setError(message); };

  // Warn before closing with unsaved changes.
  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [dirty]);

  if (!path) return <section className="p-6"><h1>Choose a file</h1><p className="mt-3">Open a file from Files to preview or edit it.</p><button className="mt-3 text-cyan-300" onClick={() => navigate("files", { node })}>Open Files</button></section>;
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-zinc-800 px-3 py-2 sm:px-4">
        <button onClick={() => navigate("files", { path: dir, node })} className="rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800">
          ← {dir.split("/").pop() || "~"}
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-zinc-100">
            {name}
            {dirty && <span className="ml-2 text-amber-400">●</span>}
          </div>
          <div className="truncate font-mono text-[11px] text-zinc-600">{path}</div>
        </div>
        {!media && state === "text" && (
          <>
            <span className="text-xs text-zinc-600">
              {fmtBytes(size)}
              {savedAt && !dirty ? " · saved" : ""}
            </span>
            {!finding && <a className="inline-flex min-h-11 items-center px-2 text-xs text-cyan-300"
              href={routeHash("edit", { path, ...(node ? { node } : {}), panel: "find" })}>Find</a>}
            <a
              href={rawUrl("/api/fs/read", { path, download: "1" })}
              download={name}
              className="rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              Download
            </a>
            <button
              onClick={save}
              disabled={!dirty || saving}
              data-testid="save-btn"
              className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save ⌘S"}
            </button>
          </>
        )}
      </div>

      {loadedPath === path && error && <div role="alert" className="m-4 rounded-lg border border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">{error}{state === "error" && <button className="ml-3 underline" onClick={() => setRetry(n => n + 1)}>Retry preview</button>}</div>}

      {media === "image" && (
        <div className="flex flex-1 items-center justify-center overflow-auto p-8">
          <img key={retry} src={rawUrl("/api/fs/read", { path })} alt={name} onError={() => mediaError("Image preview unavailable")} className="max-h-full max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
      {(media === "video" || media === "audio") && <MediaPlayer key={retry} params={params} path={path} kind={media} node={node} visible={visible} client={client} onError={mediaError} />}
      {media === "pdf" && <Suspense fallback={<div role="status" className="p-4">Loading PDF preview…</div>}>
        <PdfPreview params={params} visible={visible} onLocked={onLocked} />
      </Suspense>}

      {!media && state === "binary" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-zinc-500">
          <div className="text-4xl">📦</div>
          <div className="text-sm">Binary file — no text preview.</div>
          <a href={rawUrl("/api/fs/read", { path, download: "1" })} download={name} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800">
            Download
          </a>
        </div>
      )}
      {finding && findProblem && state === "text" && <p role="status" className="px-4 py-2 text-sm text-amber-300">{findProblem}</p>}
      {anchor && (anchorResult?.hash === hash && anchorResult.missing || state === "binary") && <p role="status" className="px-4 py-2 text-sm text-amber-300">{anchorLabel} · {anchor}</p>}
      {!media && state === "loading" && <div className="flex flex-1 items-center justify-center text-sm text-zinc-600">Loading…</div>}
      {!media && <div ref={host} data-testid="editor-host" className={`min-h-0 flex-1 overflow-hidden ${state === "text" ? "" : "hidden"}`} />}
    </div>
  );
}
