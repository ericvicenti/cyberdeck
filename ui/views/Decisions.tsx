import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, navigate } from "../lib/api";
import { decisionParams, readRoute, routeHash, useRouteTitle, writeRoute } from "../lib/navigation";

type Target = "cc" | "ion";
type Item = {
  id: string;
  title: string;
  detail?: string;
  kind: "decision" | "review" | "question";
  from?: string;
  created: string;
  project?: string;
  host?: string;
  links?: { label: string; url: string }[];
  suggested?: Target;
  source: "deck" | "ion" | "pr";
};
type Listing = { items: Item[]; errors: Record<string, string> };
type Answered = { id: string; title: string; to: Target | "done"; session?: { kind: Target; id: string; url?: string } };

const KIND_STYLE: Record<Item["kind"], string> = {
  decision: "border-amber-500/40 text-amber-300",
  review: "border-sky-500/40 text-sky-300",
  question: "border-violet-500/40 text-violet-300",
};
const TARGET_NAME: Record<Target, string> = { cc: "cc", ion: "Ion" };

function isQueueItem(item: Item): boolean {
  return !!item && typeof item.id === "string" && !!item.id && typeof item.title === "string" &&
    Object.hasOwn(KIND_STYLE, item.kind) && typeof item.created === "string" &&
    [item.from, item.detail, item.project, item.host].every(value => value == null || typeof value === "string") &&
    (item.suggested == null || Object.hasOwn(TARGET_NAME, item.suggested)) &&
    (item.links == null || (Array.isArray(item.links) && item.links.every(link =>
      typeof link?.label === "string" && typeof link.url === "string")));
}

function age(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const h = ms / 3600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} d`;
}

/** Eric's decision queue: what only he can decide or review, each answerable in place. Answering
 *  takes the item off the list and, unless it is only marked done, starts a new cc session on this
 *  machine or a new Ion session with his reply and the item's context. */
export function Decisions({ params, onLocked }: { params: URLSearchParams; onLocked: () => void }) {
  const selected = params.getAll("item");
  const adding = params.get("panel") === "add";
  const [items, setItems] = useState<Item[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState("");
  const [answered, setAnswered] = useState<Answered[]>([]);
  const lock = useRef(onLocked);
  lock.current = onLocked;
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(false);

  const load = useCallback(async () => {
    if (!mounted.current) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const r = await api<Listing>("/api/decisions", { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!Array.isArray(r?.items) || !r.items.every(isQueueItem) ||
          (r.errors != null && (typeof r.errors !== "object" || Array.isArray(r.errors) ||
            Object.values(r.errors).some(value => typeof value !== "string")))) {
        throw new Error("Invalid queue response");
      }
      setItems(r.items);
      setErrors(r.errors ?? {});
      setLoadError("");
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) return lock.current();
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    const t = setInterval(load, 60_000);
    return () => { mounted.current = false; clearInterval(t); pending.current?.abort(); };
  }, [load]);

  const missing = items ? selected.filter(id => !items.some(item => item.id === id)) : [];
  const selectedIssue = missing.length ? (errors.prs && missing.some(id => id.startsWith("pr-")) ? "Review unavailable" : "Decision not found") : "";
  const selectionTitle = selected.length === 1 ? items?.find(item => item.id === selected[0])?.title
    : selected.length ? `${selected.length} selected` : "";
  let queueTitle = selectedIssue || selectionTitle;
  if (loadError) queueTitle = "Queue unavailable";
  else if (!items && selected.length) queueTitle = "Loading decision";
  else if (!queueTitle && errors.prs) queueTitle = "Reviews unavailable";
  useRouteTitle([adding && "Add decision", queueTitle, "Decisions"].filter(Boolean).join(" · "));

  function toggleItem(id: string) {
    const ids = selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id];
    return routeHash("decisions", decisionParams(ids, adding));
  }

  const onAnswered = (a: Answered) => {
    if (!mounted.current) return;
    pending.current?.abort();
    setAnswered((prev) => [a, ...prev].slice(0, 5));
    setItems((prev) => prev?.filter((i) => i.id !== a.id) ?? prev);
    const current = readRoute();
    if (current.view === "decisions" && current.params.getAll("item").includes(a.id)) {
      current.params.delete("item", a.id);
      writeRoute("decisions", current.params, "replace");
    }
  };

  return (
    <section className="mx-auto w-full max-w-3xl px-3 pb-24 pt-4 sm:px-6" data-testid="decisions">
      <header className="mb-4 flex items-baseline gap-3">
        <h1 className="text-xl font-semibold text-zinc-100">Decisions</h1>
        <span className="text-sm text-zinc-400" data-testid="decisions-count">{items ? (items.length ? `${items.length} waiting` : errors.prs ? "reviews unavailable" : "nothing waiting") : loadError ? "unavailable" : "loading…"}</span>
        <a className="ml-auto text-sm text-zinc-400 hover:text-zinc-100" href={routeHash("decisions", decisionParams(selected, !adding))} data-testid="decisions-add-toggle">{adding ? "Cancel" : "+ Add"}</a>
      </header>

      {adding && <AddItem onAdded={stillOpen => {
        if (stillOpen && readRoute().view === "decisions") {
          const next = readRoute().params;
          next.delete("panel");
          writeRoute("decisions", next, "replace");
        }
        void load();
      }} />}

      {answered.map((a) => (
        <div key={a.id} className="mb-2 rounded border border-emerald-600/30 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-200" data-testid="decisions-answered">
          {a.to === "done" ? <>Done: {a.title}</> : <>
            Sent to {TARGET_NAME[a.to]}: {a.title}.{" "}
            {a.session?.url && (a.session.url.startsWith("#")
              ? <button className="underline" onClick={() => navigate("term", { session: a.session!.id })}>Open the session</button>
              : <a className="underline" href={a.session.url} target="_blank" rel="noreferrer">Open the Ion session</a>)}
          </>}
        </div>
      ))}

      {loadError && <p role="alert" className="mb-3 text-sm text-red-400">Couldn’t load the queue: {loadError}. <button className="underline" onClick={load}>Retry</button></p>}
      {!loadError && missing.map(id => <p role="alert" key={id} className="mb-2 text-sm text-amber-300">
        {errors.prs && id.startsWith("pr-") ? "Review unavailable" : "Decision not found"}: {id}.{" "}
        <a className="underline" href={toggleItem(id)}>Dismiss</a>{" · "}<button className="underline" onClick={load}>Retry</button>
      </p>)}
      {errors.prs && <p className="mb-3 text-xs text-zinc-500">Pull requests could not be read here ({errors.prs}).</p>}
      {items && !items.length && !loadError && !errors.prs && !missing.length && <p className="py-10 text-center text-zinc-400" data-testid="decisions-empty">Nothing is waiting for you.</p>}

      <ol className="space-y-3">
        {items?.map((item) => <DecisionCard key={item.id} item={item} expanded={selected.includes(item.id)} scrollTo={!adding && selected.length === 1 && selected[0] === item.id}
          toggleHref={toggleItem(item.id)} onAnswered={onAnswered} onLocked={onLocked} />)}
      </ol>

      <p className="mt-8 text-xs text-zinc-500">
        Agents add items with <code className="text-zinc-400">deck decide add "…"</code>. The Ion overseer’s “needs Eric” list and pull requests waiting for your review appear here too.
      </p>
    </section>
  );
}

function DecisionCard({ item, expanded, scrollTo, toggleHref, onAnswered, onLocked }: {
  item: Item; expanded: boolean; scrollTo: boolean; toggleHref: string; onAnswered: (a: Answered) => void; onLocked: () => void }) {
  const [response, setResponse] = useState("");
  const [busy, setBusy] = useState<Target | "done" | null>(null);
  const [error, setError] = useState("");
  const card = useRef<HTMLLIElement>(null);
  useEffect(() => { if (scrollTo) card.current?.scrollIntoView({ block: "nearest" }); }, [scrollTo]);
  const box = useRef<HTMLTextAreaElement>(null);
  const suggested: Target = item.suggested ?? (item.source === "ion" ? "ion" : "cc");
  const other: Target = suggested === "cc" ? "ion" : "cc";
  const long = (item.detail?.length ?? 0) > 280;

  const send = async (to: Target | "done") => {
    if (busy) return;
    if (to !== "done" && !response.trim()) { setError(`Write what ${TARGET_NAME[to]} should do first.`); box.current?.focus(); return; }
    setBusy(to); setError("");
    try {
      const r = await api<{ ok: boolean; session?: Answered["session"] }>(`/api/decisions/${encodeURIComponent(item.id)}/respond`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to, response }),
      });
      onAnswered({ id: item.id, title: item.title, to, session: r.session });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onLocked();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <li ref={card} className={`rounded-lg border ${expanded ? "border-sky-700" : "border-zinc-800"} bg-zinc-900/60 p-3`} data-testid={`decision-${item.id}`}>
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
        <span className={`rounded border px-1.5 py-px ${KIND_STYLE[item.kind]}`}>{item.kind}</span>
        {item.from && <span>{item.from}</span>}
        {item.project && <span>· {item.project}</span>}
        {age(item.created) && <span>· {age(item.created)}</span>}
      </div>
      <h2 className="text-[15px] font-medium leading-snug text-zinc-100"><a className="hover:underline" href={routeHash("decisions", { item: item.id })} aria-current={expanded ? "true" : undefined}>{item.title}</a></h2>
      {item.detail && (
        <p className={`mt-1 whitespace-pre-wrap text-sm text-zinc-300 ${long && !expanded ? "line-clamp-4" : ""}`}>{item.detail}</p>
      )}
      {long && <a className="mt-1 text-xs text-zinc-500 hover:text-zinc-300" aria-expanded={expanded} href={toggleHref}>{expanded ? "Less" : "More"}</a>}
      {item.links?.length ? (
        <div className="mt-1 flex flex-wrap gap-x-3 text-sm">
          {item.links.map((l) => <a key={l.url} className="truncate text-sky-400 hover:underline" href={l.url} target="_blank" rel="noreferrer">{l.label}</a>)}
        </div>
      ) : null}

      <textarea
        ref={box}
        value={response}
        onChange={(e) => setResponse(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(suggested); } }}
        placeholder={`Your answer, sent to ${TARGET_NAME[suggested]} as a new session…`}
        rows={2}
        className="mt-3 w-full resize-y rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
        data-testid="decision-response"
      />
      {error && <p className="mt-1 text-sm text-red-400" role="alert">{error}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="rounded bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-white disabled:opacity-50" disabled={!!busy} onClick={() => send(suggested)} data-testid={`decision-send-${suggested}`}>
          {busy === suggested ? "Starting…" : `Send to ${TARGET_NAME[suggested]}`}
        </button>
        <button className="rounded border border-zinc-600 px-3 py-1.5 text-sm text-zinc-200 hover:border-zinc-400 disabled:opacity-50" disabled={!!busy} onClick={() => send(other)} data-testid={`decision-send-${other}`}>
          {busy === other ? "Starting…" : `Send to ${TARGET_NAME[other]}`}
        </button>
        <button className="ml-auto rounded px-2 py-1.5 text-sm text-zinc-400 hover:text-zinc-100 disabled:opacity-50" disabled={!!busy} onClick={() => send("done")} data-testid="decision-done" title="Take it off the list without starting a session">
          {busy === "done" ? "…" : "Done"}
        </button>
      </div>
    </li>
  );
}

function AddItem({ onAdded }: { onAdded: (stillOpen: boolean) => void }) {
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");
  const add = async () => {
    if (!title.trim()) return;
    try {
      await api("/api/decisions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, detail }) });
      onAdded(mounted.current);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="mb-4 rounded-lg border border-zinc-800 p-3" data-testid="decisions-add">
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Something to decide later" className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100" data-testid="decisions-add-title" />
      <textarea value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Notes (optional)" rows={2} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100" />
      {error && <p className="text-sm text-red-400">{error}</p>}
      <button className="mt-2 rounded bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900" onClick={add} data-testid="decisions-add-save">Add to queue</button>
    </div>
  );
}
