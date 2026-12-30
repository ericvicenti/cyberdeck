import { useCallback, useEffect, useRef, useState } from "react";
import { claimRouteTitle, routeHash, readRoute, writeRoute } from "../lib/navigation";
import { afterglowTitle, cleanRoute, creditRoleChanged, DEFAULT_ROUTE, invalidPlayback, libraryFilterChanged, pathAcknowledgement } from "../lib/afterglow-navigation";
import { musicHash } from "../lib/spotify-navigation";

/** Afterglow's two halves: the media site in its frame, and the listening room Cyberdeck renders itself. */
export function AfterglowTabs({ tab, films = true }: { tab: "films" | "music"; films?: boolean }) {
  const node = readRoute().params.get("node");
  const link = (active: boolean, href: string, label: string, testId: string) => (
    <a href={href} data-testid={testId} aria-current={active ? "page" : undefined} className={`rounded px-2 py-0.5 ${active ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-100"}`}>{label}</a>
  );
  return (
    <span className="flex items-center gap-1 text-[12px]" data-testid="afterglow-tabs">
      {films && link(tab === "films", routeHash("applications", { app: "afterglow", route: DEFAULT_ROUTE, ...(node ? { node } : {}) }), "Films & series", "afterglow-tab-films")}
      {link(tab === "music", musicHash(node ? { node } : {}), "Music", "afterglow-tab-music")}
    </span>
  );
}

function cleanTitle(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 512 || /[\u0000-\u001f]/.test(value)) return null;
  return value.trim() || null;
}

function applicationHash(params: URLSearchParams): string {
  return routeHash("applications", params);
}

/**
 * Afterglow cooperates with this wrapper through a small, origin-bound
 * postMessage protocol. Cyberdeck owns the browser history while embedded;
 * the iframe keeps a single document alive so URL changes do not stop media.
 */
export function AfterglowFrame({
  url,
  params,
  name,
  visible = true,
}: {
  url: string;
  params: URLSearchParams;
  name: string;
  visible?: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const pendingRoute = useRef<string | null>(null);
  const filterEdit = useRef<string | null>(null);
  const childHash = useRef<string | null>(null);
  const acknowledgementTimer = useRef<number | undefined>(undefined);
  const hasResponder = useRef(false);
  const [unanswered, setUnanswered] = useState("");
  const [copiedPortal, setCopiedPortal] = useState("");
  const [manualCopy, setManualCopy] = useState("");
  const [retry, setRetry] = useState<{src:string; attempt:number}>();
  const currentParams = useRef(params);
  currentParams.current = params;

  const route = cleanRoute(params.get("route")) || DEFAULT_ROUTE;
  // The initial src already names this view. Later parent selections must
  // not expose the previous film while the child is still catching up.
  const [confirmedRoute, setConfirmedRoute] = useState(route);
  const invalid = invalidPlayback(route);
  const target = new URL(url);
  const origin = target.origin;

  // Keep the iframe document stable across outer Back/Forward navigation.
  const src = useRef<string | undefined>(undefined);
  if (!invalid && !src.current) {
    target.searchParams.set("cyberdeck", location.origin);
    target.hash = route;
    src.current = target.href;
  }

  const sendRoute = useCallback(() => {
    if (!visible || invalid || location.hash !== applicationHash(currentParams.current)) return;
    filterEdit.current = null;
    pendingRoute.current = cleanRoute(currentParams.current.get("route")) || DEFAULT_ROUTE;
    const requestedHash = location.hash;
    window.clearTimeout(acknowledgementTimer.current);
    setUnanswered("");
    acknowledgementTimer.current = window.setTimeout(() => {
      if (location.hash === requestedHash && pendingRoute.current !== null) setUnanswered(requestedHash);
    }, 5000);
    frame.current?.contentWindow?.postMessage(
      {
        type: "cyberdeck:navigate",
        route: pendingRoute.current,
      },
      origin,
    );
  }, [origin, visible, invalid]);

  useEffect(() => {
    if (!visible || invalid) return;
    let releaseTitle = claimRouteTitle(name);

    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return;

      if (location.hash !== applicationHash(currentParams.current)) return;
      const data = event.data;
      const incoming = cleanRoute(data?.route);
      if (!incoming) return;

      if (data.type === "afterglow:ready") {
        sendRoute();
        return;
      }

      // Parent Back/Forward wins over child events queued for the old route.
      // A title/navigation acknowledgement for the requested route reopens it.
      if (data.type !== "afterglow:title" && data.type !== "afterglow:navigation") return;
      const pending = pendingRoute.current;
      const normalized = pending !== null && incoming !== pending;
      if (normalized && incoming !== pathAcknowledgement(pending)) return;
      hasResponder.current = true;
      pendingRoute.current = null;
      window.clearTimeout(acknowledgementTimer.current);
      setUnanswered("");

      if (normalized || data.type === "afterglow:navigation") {
        const next = new URLSearchParams(currentParams.current);
        next.set("route", incoming);
        const hash = applicationHash(next);
        if (location.hash !== hash) {
          // The child has already applied this route. Echoing it back could
          // overwrite a second selection while the first acknowledgement travels.
          const previous = currentParams.current.get("route") || DEFAULT_ROUTE;
          const editing = !pending && data.mode === "replace" && libraryFilterChanged(previous, incoming);
          // Fragment clients already push chip clicks and replace repairs.
          const creditClick = data.routeFormat !== "fragment" && creditRoleChanged(previous, incoming);
          const replace = editing ? filterEdit.current === location.hash
            : normalized || (data.mode === "replace" && !creditClick);
          filterEdit.current = editing ? hash : null;
          childHash.current = hash;
          currentParams.current = next;
          writeRoute("applications", next, replace ? "replace" : "push");
        }
      }

      const activeRoute = cleanRoute(currentParams.current.get("route")) || DEFAULT_ROUTE;
      if (incoming === activeRoute) {
        setConfirmedRoute(incoming);
        const childTitle = afterglowTitle(incoming, cleanTitle(data.title), data.routeFormat === "fragment");
        if (childTitle) {
          releaseTitle();
          releaseTitle = claimRouteTitle(childTitle);
        }
      }
    };

    window.addEventListener("message", receive);
    return () => {
      window.clearTimeout(acknowledgementTimer.current);
      window.removeEventListener("message", receive);
      releaseTitle();
    };
  }, [name, origin, sendRoute, visible, invalid]);

  const hash = applicationHash(params);
  useEffect(() => {
    if (!visible || location.hash !== hash || params.get("route") === route) return;
    const canonical = new URLSearchParams(params);
    canonical.set("route", route);
    writeRoute("applications", canonical, "replace");
  }, [hash, route, visible]);
  useEffect(() => {
    const fromChild = childHash.current === hash;
    childHash.current = null;
    if (!fromChild) sendRoute();
  }, [hash, sendRoute]);

  const unavailable = visible && !invalid && unanswered === hash;
  useEffect(() => {
    if (visible && invalid) return claimRouteTitle(`Invalid playback link · ${name}`, hash);
    if (unavailable) return claimRouteTitle(`View unavailable · ${name}`, hash);
  }, [visible, invalid, unavailable, hash, name]);
  const standalone = new URL(url);
  standalone.searchParams.delete("cyberdeck");
  standalone.hash = route;
  // Probe's host-only sign-in cookie is available to its own dashboard.
  const portal = origin === "https://probe.vicenti.net:8444" && location.origin !== "https://probe.vicenti.net"
    ? "https://probe.vicenti.net/deck/" + hash : undefined;
  function retryConnection() {
    if (hasResponder.current) { sendRoute(); return; }
    const next = new URL(standalone);
    next.searchParams.set("cyberdeck", location.origin);
    setUnanswered("");
    setRetry(previous => ({src:next.href, attempt:(previous?.attempt || 0) + 1}));
    sendRoute();
  }

  return (
    <section className="flex h-full flex-col" aria-label={name}>
      <div className="flex shrink-0 items-center gap-4 border-b border-zinc-800 px-4 py-2 text-sm">
        <a data-tv-frame-back href={routeHash("applications", readRoute().params.has("node") ? { node: readRoute().params.get("node")! } : {})} className="text-cyan-300">
          ← Applications
        </a>
        <strong>{name}</strong>
        <AfterglowTabs tab="films" />
        <span className="flex-1" />
        <button
          disabled={invalid}
          onClick={() =>
            frame.current?.contentWindow?.postMessage({ type: "cyberdeck:reload" }, origin)
          }
        >
          Reload
        </button>
      </div>
      {visible && invalid && <div role="alert" className="p-4">
        <h1>Invalid playback link</h1>
        <a className="inline-flex min-h-11 items-center underline" href={routeHash("applications", {
          app: "afterglow", route: "library", ...(params.get("node") ? { node: params.get("node")! } : {}),
        })}>Go to library</a>
      </div>}
      {unavailable && <div role="alert" className="flex flex-wrap items-center gap-x-4 border-b border-zinc-800 px-4 py-2 text-sm">
        <span>Afterglow hasn’t confirmed this view.</span>
        {portal && <>
          <button className="min-h-11 underline" onClick={async () => {
            try { await navigator.clipboard.writeText(portal); setCopiedPortal(portal); }
            catch { setManualCopy(portal); }
          }}>{copiedPortal === portal ? "Probe link copied" : "Copy Probe link"}</button>
          {manualCopy === portal && <input aria-label="Probe link" className="min-w-0 bg-transparent" value={portal} readOnly autoFocus onFocus={event => event.currentTarget.select()} />}
          <span>Open the copied link in a signed-in browser.</span>
        </>}
        <a className="inline-flex min-h-11 items-center underline" href={standalone.href} target="_blank" rel="noopener noreferrer">Open Afterglow separately</a>
        <button className="min-h-11 underline" onClick={retryConnection}>Retry connection</button>
      </div>}
      {visible && !invalid && !unavailable && confirmedRoute !== route && <p role="status" className="p-4">Opening Afterglow…</p>}
      {src.current && <iframe
        hidden={invalid || unavailable || confirmedRoute !== route}
        key={retry?.attempt || 0}
        ref={frame}
        data-testid="afterglow-frame"
        referrerPolicy="origin"
        data-tv-autofocus
        onLoad={event => {
          sendRoute();
          const input = window as Window & { __cyberdeckInputBridge?: unknown; __cyberdeckTV?: { focusElement: (el: HTMLElement) => void } };
          if (visible && input.__cyberdeckInputBridge) input.__cyberdeckTV?.focusElement(event.currentTarget);
        }}
        title={name}
        src={retry?.src || src.current}
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
        allowFullScreen
        className="min-h-0 w-full flex-1 border-0 bg-black"
      />}
    </section>
  );
}
