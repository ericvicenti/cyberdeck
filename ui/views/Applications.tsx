import { useRouteTitle, routeHash, readRoute } from "../lib/navigation";
import { isMusicRoute } from "../lib/spotify-navigation";
import { Spotify } from "./Spotify";
import { AfterglowTabs } from "./AfterglowFrame";
import { ApplicationFrames } from "./ApplicationFrames";
import { Vault } from "./Vault";
import { VaultPlayer } from "./VaultPlayer";
import type { VaultGame } from "../../src/shared/vimm";
import { pairingOrigin } from "../lib/pairing";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../lib/api";
import { GamesSection } from "./Games";
import { inCasework, openNative, type CaseworkApp } from "./CaseworkConsole";
import { CaseworkConsoles } from "./CaseworkConsoles";
type Application = { id: string; name: string; description: string; url: string };
/** The app Back returns from; its card takes focus again on the list. */
let lastApp = "";
/** `casework.apps` are the example apps that run natively in the Casework Desk app (the kitchen sink). */
type Listing = { applications: Application[]; casework?: { apps: CaseworkApp[]; devices: { id: string }[]; kiosk: boolean } };
function ConnectCasework({ kiosk, done, onLocked }: { kiosk: boolean; done: string; onLocked: () => void }) {
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const reveal = async () => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setLoading(true);
    setError("");
    try {
      const origin = await pairingOrigin();
      const data = await api<{ qr: string }>("/api/casework/pairing?url=" + encodeURIComponent(origin), { signal: request.signal });
      if (!data || typeof data.qr !== "string" || !data.qr) throw new Error("The machine did not return a pairing QR.");
      if (!request.signal.aborted) setQr(data.qr);
    } catch (e) {
      if (!request.signal.aborted) {
        if (e instanceof ApiError && e.status === 401) onLocked();
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setLoading(false);
    }
  };
  return <div role="dialog" aria-label="Connect Casework" className="mt-4 max-w-md rounded-xl border border-zinc-700 bg-zinc-900 p-5">
    <h2 className="text-lg">Connect buoy</h2>
    <p className="my-3 text-sm text-zinc-400">In Casework, open Server settings → Scan pairing QR → Use this server. Keep Tailscale connected. {kiosk ? "This gives control of this machine’s whole Cyberdeck screen, with the deck and its example apps underneath." : "The device then runs the whole deck, with the example apps under Apps."}</p>
    {error && <p role="alert" className="my-2 text-sm text-red-300">{error}</p>}
    {qr ? <img className="w-full max-w-72" alt="Casework pairing QR" src={"data:image/svg+xml," + encodeURIComponent(qr)} /> :
      <button onClick={reveal} disabled={loading} className="mr-4 min-h-11 text-cyan-300">{loading ? "Loading QR…" : "Show pairing QR"}</button>}
    <a href={done} className="inline-flex min-h-11 items-center text-cyan-300">Done</a>
  </div>;
}

export function Applications({ params, onLocked, visible = true }: { params: URLSearchParams; onLocked: () => void; visible?: boolean }) {
  const [vaultGame, setVaultGame] = useState<VaultGame | null>(null);
  const [vaultLibraryVersion, setVaultLibraryVersion] = useState(0);
  const [apps, setApps] = useState<Application[]>([]);
  const [casework, setCasework] = useState<Listing["casework"]>();
  const [loaded, setLoaded] = useState(false);
  const [listingError, setListingError] = useState("");
  const [denied, setDenied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(n => n + 1);
  const lock = useRef(onLocked);
  lock.current = onLocked;
  useEffect(() => {
    if (!visible) return;
    const request = new AbortController();
    api<Listing>("/api/applications", { signal: request.signal }).then(r => {
      if (request.signal.aborted) return;
      if (!Array.isArray(r?.applications) || r.applications.some(a => !a || typeof a.id !== "string" || !a.id || typeof a.name !== "string" || typeof a.url !== "string" || (a.description != null && typeof a.description !== "string")) ||
        r.casework && (!Array.isArray(r.casework.apps) || !Array.isArray(r.casework.devices) || r.casework.apps.some(a => !a || !a.id || typeof a.name !== "string" || typeof a.description !== "string"))) {
        throw new Error("The machine returned an invalid application list.");
      }
      const entries = r.applications.filter(a => {
        try { return ["http:", "https:"].includes(new URL(a.url).protocol); } catch { return false; }
      });
      setApps(entries);
      setCasework(r.casework);
      setLoaded(true);
      setListingError("");
      setDenied(false);
    }).catch(e => {
      if (request.signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) lock.current();
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setApps([]); setCasework(undefined); setLoaded(false); setDenied(true);
      }
      setListingError(e instanceof Error ? e.message : String(e));
    });
    return () => request.abort();
  }, [visible, attempt]);
  const node = params.get("node");
  const listParams: Record<string, string> = node ? { node } : {};
  const listUrl = routeHash("applications", listParams);
  const connect = !params.get("app") && params.get("panel") === "connect";
  const app = apps.find(a => a.id === params.get("app"));
  if (params.get("app")) lastApp = params.get("app")!;
  const example = casework?.apps.find(a => a.id === params.get("app"));
  // Afterglow's music tab is the listening room Cyberdeck renders itself; it needs no configured app.
  const music = isMusicRoute("applications", params);
  const [musicOpened, setMusicOpened] = useState(visible && music);
  useEffect(() => { if (visible && music) setMusicOpened(true); }, [visible, music]);
  const missing = loaded && !!params.get("app") && !app && !example && !music && !["vimm", "steam"].includes(params.get("app")!);
  const listingUnavailable = !!listingError && !music && !["vimm", "steam"].includes(params.get("app") || "") && (!loaded || missing);
  useRouteTitle(!visible ? undefined : listingUnavailable ? "Applications unavailable" : missing ? "Application not found" : connect ? "Connect Casework · Applications" : undefined);
  const content = () => {
  if (!visible || music) return null;
  if (listingUnavailable) return <section className="p-6"><h1 className="text-xl">Applications unavailable</h1><p role="alert" className="my-3 text-red-300">{listingError}</p><button onClick={retry} className="min-h-11 text-cyan-300">Retry reading applications</button></section>;
  if (missing) return <section className="p-6"><h1 className="text-xl">Application not found</h1><p className="my-3">“{params.get("app")}” is not configured on this machine.</p><a href={listUrl}>← Applications</a></section>;
  if (params.get("app") === "vimm") return <Vault params={params} onLocked={onLocked} play={setVaultGame} playing={vaultGame} libraryVersion={vaultLibraryVersion} />;
  if (params.get("app") === "steam") return <Vault params={new URLSearchParams("tab=steam")} onLocked={onLocked} play={setVaultGame} playing={vaultGame} libraryVersion={vaultLibraryVersion} />;
  if (example) return null;
  if (app) return null;
  if (params.get("app") && !loaded) return <p role="status" className="p-6">Reading applications…</p>;
  return <section className="h-full overflow-auto p-6"><h1 className="text-2xl font-semibold">Applications</h1><p className="mt-2 text-sm text-zinc-400">Your apps in Cyberdeck.</p><a className="mt-4 mr-3 inline-flex min-h-11 items-center rounded-lg border border-zinc-700 px-4 text-sm" href={routeHash("controls")}>Controller &amp; keyboard controls</a>
    <a className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-cyan-700 px-4 text-sm text-cyan-300" href={routeHash("applications", {...listParams, panel:"connect"})}>Connect Casework remote</a>
    {connect && <ConnectCasework key={listUrl} kiosk={!!casework?.kiosk} done={listUrl} onLocked={onLocked} />}
    {listingError && <p role="alert" className="mt-4 text-red-300">Could not refresh applications: {listingError} <button onClick={retry} className="underline">Retry reading applications</button></p>}
    <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3"><a href={routeHash("applications", {...listParams, app:"vimm"})} className="rounded-xl border border-lime-900 bg-zinc-900 p-6 text-left hover:border-lime-400"><span className="mb-4 block text-3xl text-lime-300">◈</span><strong className="text-xl">The Vault</strong><p className="mt-2 text-sm text-zinc-400">Rediscover the classics. Browse and search Vimm’s Lair with box art, console collections, and your own saved list.</p><span className="mt-5 block text-sm text-lime-300">Explore The Vault →</span></a>{apps.map(a => <a key={a.id} data-tv-autofocus={a.id === lastApp || undefined} href={routeHash("applications", {...listParams, app:a.id})} className="rounded-xl border border-zinc-800 bg-zinc-900 p-6 text-left hover:border-cyan-500">
      <span className="mb-4 block text-3xl text-lime-300">▶</span><strong className="text-xl">{a.name}</strong><p className="mt-2 text-sm text-zinc-400">{a.description}</p><span className="mt-5 block text-sm text-cyan-300">Open {a.name} →</span>
    </a>)}{casework?.apps.map(a => <div key={a.id} className="rounded-xl border border-lime-900 bg-zinc-900 text-left hover:border-lime-400">
      <a className="block p-6" data-testid={`app-${a.id}`} href={routeHash("applications", {...listParams, app:a.id})}>
      <span className="mb-4 block text-3xl text-lime-300">◈</span><strong className="text-xl">{a.name}</strong><span className="hud-badge ml-3 align-middle text-lime-300">Casework example</span><p className="mt-2 text-sm text-zinc-400">{a.description}</p>
      <span className="mt-5 block text-sm text-lime-300">{inCasework() ? "Open the console, or run it on this device" : casework.devices.length ? `Open ${a.name} · ${casework.devices.length} device${casework.devices.length === 1 ? "" : "s"} connected →` : `Open ${a.name} →`}</span>
      </a>
      {inCasework() && <button data-testid={`app-${a.id}-native`} onClick={() => openNative(a.id)} className="mx-6 mb-4 inline-block rounded-lg border border-lime-600 px-3 py-2 text-sm text-lime-300">Run on this device →</button>}
    </div>)}</div>{loaded && !apps.length && !casework?.apps.length && <p className="mt-6 text-zinc-400">No additional applications configured on this machine.</p>}
    <GamesSection />
  </section>;
  };
  const musicActive = visible && music;
  return <>{content()}
    {vaultGame && <VaultPlayer key={vaultGame.id} game={vaultGame}
      visible={visible && params.get("app") === "vimm" && params.get("game") === vaultGame.id}
      close={() => setVaultGame(null)} changed={() => setVaultLibraryVersion(n => n + 1)} />}
    {!denied && <CaseworkConsoles app={example} params={params} visible={visible && !music} onLocked={onLocked} />}
    {musicOpened && (
      <div className={musicActive ? "flex h-full flex-col" : "hidden"} inert={!musicActive} aria-hidden={!musicActive} data-testid="afterglow-music">
        <div className="flex shrink-0 items-center gap-4 border-b border-zinc-800 px-4 py-2 text-sm">
          <a data-tv-frame-back href={routeHash("applications", readRoute().params.has("node") ? { node: readRoute().params.get("node")! } : {})} className="text-cyan-300">← Applications</a>
          <strong>{app?.name ?? "Afterglow"}</strong>
          <AfterglowTabs tab="music" films={!!app} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto"><Spotify visible={musicActive} params={params} /></div>
      </div>
    )}
    {!denied && <ApplicationFrames app={music ? undefined : app} params={params} visible={visible && !music} />}</>;

}
