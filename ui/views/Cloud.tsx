import { routeHash, updateParams, useRouteTitle } from "../lib/navigation";
// Cloud AI: ChatGPT and Claude accounts driven through the node's remote browser,
// with every conversation archived into the Deck repo.
import { useEffect, useRef, useState } from "react";
import { readPrivateNode, post, navigate, routeNode, ApiError } from "../lib/api";
import { useFleet } from "../lib/fleet";
import { NodePicker } from "../components/NodePicker";
import { isoAgo } from "../lib/control";
import { Panel, Empty } from "./Projects";
import { Markdown } from "./Markdown";
import { RemoteBrowser, type RemoteBrowserState } from "./RemoteBrowser";

type ProviderState = { status: "ok" | "needs_login" | "unavailable" | "never"; lastSync: string | null; lastError: string | null; conversations: number; syncing: boolean; profileExists: boolean; browserOpen: boolean };
type Summary = { archiveDir: string; providers: Record<string, ProviderState> };
type Conv = { host: string; tool: string; id: string; title: string; started: string; updated: string; file: string; messages: number; url: string };
type Profiles = { available: boolean; reason?: string; profiles: { name: string; open: boolean; exists: boolean; url?: string }[] };

const PROVIDERS = [
  { key: "chatgpt", label: "ChatGPT", home: "https://chatgpt.com/", tone: "neon-green" },
  { key: "claude", label: "Claude", home: "https://claude.ai/", tone: "neon-amber" },
] as const;

const STATUS: Record<ProviderState["status"], { led: string; text: string }> = {
  ok: { led: "led led-on", text: "ARCHIVING" },
  needs_login: { led: "led led-warn", text: "LOGIN NEEDED" },
  unavailable: { led: "led led-err", text: "UNAVAILABLE" },
  never: { led: "led led-off", text: "NOT SYNCED" },
};

type CloudRead<T> = { owner: string; value?: T; error?: string };

// Each result is bound to the machine, entity and query that requested it.
// Polls share a request while pending. Retrying or leaving invalidates older reads.
function useCloudRead<T>(owner: string, enabled: boolean, read: (signal: AbortSignal) => Promise<T>,
  label: string, onLocked: () => void, attempt: number, interval = 0, delay = 0) {
  const [result, setResult] = useState<CloudRead<T>>();
  const readRef = useRef(read), lockRef = useRef(onLocked);
  readRef.current = read; lockRef.current = onLocked;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let pending = false;
    const tick = async () => {
      if (pending) return;
      pending = true;
      try {
        const value = await readRef.current(AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]));
        if (!controller.signal.aborted) setResult({owner, value});
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) lockRef.current();
        const error = e instanceof ApiError && [401,403].includes(e.status) ? label + " access denied" :
          e instanceof ApiError && e.status === 404 && label === "Conversation" ? "Conversation not found" : label + " unavailable";
        setResult({owner, error});
      } finally { pending = false; }
    };
    const timer = setTimeout(tick, delay);
    const poll = interval ? setInterval(tick, interval) : undefined;
    return () => { controller.abort(); clearTimeout(timer); clearInterval(poll); };
  }, [owner, enabled, attempt, interval, delay, label]);
  return enabled && result?.owner === owner ? result : undefined;
}

/** The browser profiles (and their logins) live on one machine, named in the URL (`?node=`) and picked
 *  beside the profile. The archive is in the Deck repo, read from the same machine. */
export function Cloud({ params, onLocked }: { params: URLSearchParams; onLocked: () => void }) {
  const node = routeNode(params);
  const fleet = useFleet(), { targets } = fleet;
  const machine = targets.find(t => t.id === node);
  const where = machine?.name || node || "this machine";
  const machineProblem = node && (!fleet.fleet ? (fleet.error ? "Machine list unavailable" : "") :
    !machine ? "Machine not found" : !machine.online ? "Machine offline" : "");
  const ready = !node || !!fleet.fleet && !!machine?.online && !machineProblem;
  const [attempt, setAttempt] = useState(0);
  const retry = () => { if (node) void fleet.refresh(); setAttempt(value => value + 1); };
  const profile = params.get("profile") ?? "chatgpt";
  const navUrl = params.get("url") ?? undefined;
  const q = params.get("q") || "", page = Number(params.get("page") || "1");
  const setQ = (value: string) => updateParams({q:value, page:null}, "edit");
  const conversation = params.get("conversation") || "";
  const provider = params.get("provider") || "chatgpt";
  const knownProvider = PROVIDERS.some(p => p.key === provider);
  const [browserState, setBrowserState] = useState<{profile:string; url:string; title:string} | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const read = <T,>(path:string, signal:AbortSignal) => readPrivateNode<T>(node, path, signal);
  const summary = useCloudRead(node, ready, async signal => {
    const value = await read<Summary>("/api/cloud",signal);
    if (!value?.providers || !PROVIDERS.every(p => value.providers[p.key]?.status in STATUS)) throw new Error("Invalid summary");
    return value;
  }, "Provider status", onLocked, attempt, 8000);
  const sum = summary?.value;
  const profileRead = useCloudRead(node, ready, async signal => {
    const value = await read<Profiles>("/api/browser/profiles", signal);
    if (typeof value?.available !== "boolean" || !Array.isArray(value.profiles) || !value.profiles.every(p => typeof p?.name === "string")) throw new Error("Invalid profiles");
    return value;
  }, "Browser", onLocked, attempt, 8000);
  const profiles = profileRead?.value;
  const listRead = useCloudRead(JSON.stringify([node,q,sum?.providers.chatgpt.conversations,sum?.providers.claude.conversations]), ready, async signal => {
    const rows = await Promise.all(PROVIDERS.map(async p => {
      const items = await read<Conv[]>(`/api/cloud/${p.key}/conversations?q=${encodeURIComponent(q)}`,signal);
      if (!Array.isArray(items) || !items.every(c => c && typeof c.id === "string" && typeof c.updated === "string" && typeof c.title === "string" && typeof c.tool === "string")) throw new Error("Invalid archive");
      return items;
    }));
    return rows.flat().sort((a,b) => b.updated.localeCompare(a.updated) || a.tool.localeCompare(b.tool) || a.id.localeCompare(b.id));
  }, "Archive", onLocked, attempt, 0, 200);
  const convs = listRead?.value || [];
  const pageSize = 300, pages = Math.max(1,Math.ceil(convs.length / pageSize));
  const pageProblem = listRead?.value && page > pages ? "Archive page not found" : "";
  const sel = conversation ? convs.find(c => c.id === conversation && (c.tool === "chatgpt" ? "chatgpt" : "claude") === provider) : undefined;
  const archiveLink = (changes:Record<string,string>) => {
    const next = new URLSearchParams(params);
    for (const [k,v] of Object.entries(changes)) if (v) next.set(k,v); else next.delete(k);
    return routeHash("cloud", next);
  };
  const docRead = useCloudRead(JSON.stringify([node,provider,conversation]), ready && !!conversation && knownProvider, async signal => {
    const value = await read<{frontmatter:Record<string,string>; markdown:string}>(`/api/cloud/${provider}/conversations/${encodeURIComponent(conversation)}`,signal);
    if (!value?.frontmatter || typeof value.frontmatter !== "object" || Array.isArray(value.frontmatter) || !Object.values(value.frontmatter).every(x => typeof x === "string") || typeof value.markdown !== "string") throw new Error("Invalid conversation");
    return value;
  }, "Conversation", onLocked, attempt);
  const doc = docRead?.value, docError = conversation && !knownProvider ? "Archive provider not found" : docRead?.error;
  const archiveView = !!(conversation || q || page > 1);
  const [connectedProfile,setConnectedProfile] = useState("");
  const connectBrowser = !archiveView || !!navUrl || connectedProfile === profile;
  useEffect(() => {
    if (connectBrowser && ready && profiles?.available && profiles.profiles.some(p => p.name === profile)) setConnectedProfile(profile);
  }, [connectBrowser, ready, profiles, profile]);
  const invalidUrl = navUrl !== undefined && (() => { try { const target = new URL(navUrl); return !["https:", "http:"].includes(target.protocol) || /[\u0000-\u001f]/.test(navUrl); } catch { return true; } })();
  const browserError = invalidUrl ? "Invalid browser URL" : profileRead?.error || (profiles && !profiles.available ? "Browser unavailable" : profiles && !profiles.profiles.some(p => p.name === profile) ? "Browser profile not found" : "");
  const currentBrowserState = browserState?.profile === profile ? browserState : null;
  const browserTitle = currentBrowserState?.title || (() => { try { return currentBrowserState?.url ? new URL(currentBrowserState.url).hostname : ""; } catch { return ""; } })();
  const archiveTitle = pageProblem || listRead?.error || [q && `Search: ${q}`, page > 1 && `Page ${page}`].filter(Boolean).join(" · ");
  const detailTitle = machineProblem || (conversation ? docError || doc?.frontmatter.title || sel?.title || conversation :
    archiveView ? archiveTitle : browserError || browserTitle || (node ? where : ""));
  useRouteTitle(detailTitle ? `${detailTitle} · Cloud` : undefined);

  const onBrowserState = (value: RemoteBrowserState) => {
    // A page event arriving between hashchange and React cleanup belongs to the old view.
    if (location.hash !== routeHash("cloud", params)) return;
    setBrowserState({ profile, url: value.url, title: value.title });
    if (!/^https?:\/\//.test(value.url)) return;
    const current = new URLSearchParams(location.hash.split("?")[1] ?? "").get("url");
    if (current === value.url) return;
    updateParams({ url: value.url }, value.navigation === "initial" || value.navigation === "restore" ? "replace" : "push");
  };

  const sync = async (p: string) => { try { await post(`/api/cloud/${p}/sync`, {}, node); setMsg(`${p}: sync started on ${where}`); setAttempt(value => value + 1); } catch (e) { setMsg(String(e instanceof Error ? e.message : e)); } };
  const openSite = (p: typeof PROVIDERS[number]) => updateParams({ profile: p.key, url: p.home });

  return (
    <div className="h-full overflow-y-auto px-4 py-4 sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <div>
          <h1 className="hud-label text-base text-cyan-300">Cloud</h1>
          <p className="text-xs text-zinc-500">ChatGPT and Claude accounts through {where}'s browser · archive in <span className="font-mono text-zinc-400">{sum?.archiveDir ?? "…"}</span>{msg ? <span className="ml-2 text-amber-300">{msg}</span> : null}</p>
        </div>

        {machineProblem && <div role="alert">{machineProblem} · {where} <button type="button" onClick={retry}>Retry</button></div>}
        {summary?.error && !machineProblem && <div role="status">{summary.error} <button type="button" onClick={retry}>Retry provider status</button></div>}
        {/* provider cards */}
        <div className="grid gap-3 sm:grid-cols-2">
          {PROVIDERS.map((p) => {
            const s = sum?.providers[p.key];
            const st = STATUS[s?.status ?? "never"];
            return (
              <div key={p.key} className="hud-card p-3">
                <div className="flex items-center gap-2">
                  <span className={s?.syncing ? "led led-run" : st.led} />
                  <span className={`hud-label text-[12px] ${p.tone}`}>{p.label}</span>
                  <span className="hud-badge">{s?.syncing ? "SYNCING" : s ? st.text : "UNKNOWN"}</span>
                  <div className="flex-1" />
                  <span className="hud-stat text-lg">{s?.conversations ?? "—"}</span>
                  <span className="text-[10px] uppercase tracking-widest text-zinc-500">saved</span>
                </div>
                <div className="pt-1 text-[11px] text-zinc-500">
                  {s?.lastSync ? `last sync ${isoAgo(s.lastSync)}` : s ? "never synced" : ""}
                  {s?.lastError ? <span className="ml-2 text-amber-300/80" title={s.lastError}>· {s.lastError.slice(0, 80)}</span> : null}
                </div>
                {s?.status === "needs_login" && <div className="pt-1 text-[11px] text-amber-300">Log in below (profile <span className="font-mono">{p.key}</span>), then press Sync now.</div>}
                {s && !s.profileExists && s.status === "never" && <div className="pt-1 text-[11px] text-zinc-400">Not connected yet: press Open, log in once in the browser below, then Sync now.</div>}
                <div className="flex gap-2 pt-2">
                  <button onClick={() => openSite(p)} className="rounded border border-cyan-500/40 px-2 py-1 text-[11px] text-cyan-300 hover:bg-cyan-500/10">Open</button>
                  <button onClick={() => sync(p.key)} disabled={!s || !ready || s.syncing} className="rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">{s?.syncing ? "Syncing…" : "Sync now"}</button>
                </div>
              </div>
            );
          })}
        </div>

        {/* remote browser */}
        <Panel
          title="Remote browser"
          right={
            <div className="flex items-center gap-2 text-[11px]">
              {targets.length > 1 && <NodePicker value={node} onChange={(n) => navigate("cloud", { node: n || undefined, profile })} targets={targets} testId="cloud-node" title="which machine's browser" />}
              <select value={profile} onChange={(e) => { updateParams({ profile: e.target.value, url: null }); }} className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-300">
                {(profiles?.profiles ?? [{ name: "chatgpt" }, { name: "claude" }, { name: "default" }]).map((pr) => <option key={pr.name} value={pr.name}>{pr.name}{"open" in pr && pr.open ? " ●" : ""}</option>)}
              </select>
              <span className="text-zinc-500">profile · logins persist on {where}</span>
            </div>
          }
        >
          {!ready ? <Empty>{machineProblem || "Looking up machine…"}</Empty> : browserError ? (
            <div role="alert"><Empty>{browserError}{profiles?.reason ? `: ${profiles.reason}` : ""}</Empty>{profileRead?.error && <button type="button" onClick={retry}>Retry browser</button>}</div>
          ) : !profiles ? (
            <Empty>Loading browser profiles…</Empty>
          ) : !connectBrowser ? <button className="hud-badge px-2 py-1" onClick={() => setConnectedProfile(profile)}>Connect to browser</button> : (
            <RemoteBrowser key={`${node}:${profile}`} profile={profile} node={node} url={navUrl} onState={onBrowserState} />
          )}
        </Panel>

        {/* archive */}
        <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Panel title={`Archived conversations (${convs.length})`} right={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="search titles" className="w-40 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-zinc-500" />}>
            {listRead?.error ? <div role="alert">{listRead.error} <button onClick={retry}>Retry archive</button></div> :
              !listRead?.value ? <Empty>{machineProblem || "Reading archive…"}</Empty> : pageProblem ? <div role="alert">{pageProblem}</div> :
              !convs.length && <Empty>{q ? "No matching conversations." : "Nothing archived yet."}</Empty>}
            {(pages > 1 || page > 1) && <nav aria-label="Archive pages" className="flex items-center gap-3 text-xs">
              {page > 1 && <a href={archiveLink({page:pageProblem || page === 2 ? "" : String(page-1)})}>{pageProblem ? "First page" : "Previous page"}</a>}
              <span>Page {page}</span>
              {page < pages && <a href={archiveLink({page:String(page+1)})}>Next page</a>}
            </nav>}
            <div className="max-h-[60vh] overflow-y-auto">
              {convs.slice((page-1)*pageSize, page*pageSize).map((c) => (
                <a key={`${c.tool}-${c.id}`} href={archiveLink({conversation:c.id,provider:c.tool === "chatgpt" ? "" : "claude"})} className={`hud-row flex w-full items-center gap-2 px-1 py-1 text-left ${sel?.id === c.id ? "bg-cyan-500/10" : ""}`}>
                  <span className={`shrink-0 rounded px-1 text-[10px] ${c.tool === "chatgpt" ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}>{c.tool === "chatgpt" ? "gpt" : "claude"}</span>
                  <span className="w-12 shrink-0 text-[10px] text-zinc-500">{isoAgo(c.updated)}</span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-zinc-200" title={c.title}>{c.title}</span>
                  <span className="shrink-0 text-[10px] text-zinc-600">{c.messages} msg</span>
                </a>
              ))}
            </div>
          </Panel>
          <Panel
            title={doc?.frontmatter.title || sel?.title || "Conversation"}
            right={sel ? (
              <div className="flex gap-2">
                <button onClick={() => { updateParams({ profile: sel.tool === "chatgpt" ? "chatgpt" : "claude", url: sel.url }); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="rounded border border-cyan-500/40 px-2 py-0.5 text-[10px] text-cyan-300 hover:bg-cyan-500/10">Open live in browser</button>
                <a href={sel.url} target="_blank" rel="noreferrer" className="rounded border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800">Site ↗</a>
              </div>
            ) : null}
          >
            {!conversation && <Empty>Select an archived conversation.</Empty>}
            {docError && <p role="alert">{docError} {knownProvider && <button type="button" onClick={retry}>Retry conversation</button>}</p>}
            {conversation && !doc && !docError && <Empty>Loading…</Empty>}
            {conversation && doc && (
              <div className="max-h-[70vh] overflow-y-auto">
                <div className="pb-2 font-mono text-[10px] text-zinc-500">{doc.frontmatter.provider} · {doc.frontmatter.model ?? "model unknown"} · {doc.frontmatter.messages} messages · updated {doc.frontmatter.updated} · <span className="text-zinc-600">{sel?.file}</span></div>
                <Markdown text={doc.markdown} className="text-[12px]" />
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
