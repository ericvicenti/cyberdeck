// Seed's own agents UI, embedded: agents, sessions with their tool calls and runs, triggers, memory,
// tools and MCP servers, system prompt, collaborators and settings. Cyberdeck only supplies the host
// (ui/lib/seed-agents.ts) and keeps the route in its hash URL (#/seed?r=<path>). The published
// package keeps this view aligned with the UI Seed ships without copying that UI into Cyberdeck.
import { useEffect, useMemo, useRef } from "react";
import { seedListTitle } from "../lib/seed-route-title";
import { useSeedReadOutcome } from "../lib/seed-read-outcome";
import { routeHash, updateParams, useRouteTitle, nodeName } from "../lib/navigation";
import { SeedAgentsProvider, SeedAgentsView, seedAgentsRouteFromPath, seedAgentsRouteToPath, type SeedAgentsRoute } from "@seed-hypermedia/agents-ui";
import "@seed-hypermedia/agents-ui/styles.css";
import "./seed-agents.css";
import { ApiError, navigate, routeNode } from "../lib/api";
import { useFleet } from "../lib/fleet";
import { NodePicker } from "../components/NodePicker";
import { seedHash, useSeedAgentsHost } from "../lib/seed-agents";

/** The whole agents UI at the route in the hash (`#/seed?r=…[&node=<id>]`): the Seed identity and agents
 *  server of one machine, named in the URL and picked in the bar above the view. */
export default function SeedAgents({ params, onLocked }: { params: URLSearchParams; onLocked: () => void }) {
  const path = params.get("r") ?? "";
  const node = routeNode(params);
  const { targets, fleet } = useFleet();
  const target = targets.find((t) => t.id === node);
  const parsed = useMemo(() => {
    try {
      const route = seedAgentsRouteFromPath(path);
      const canonical = seedAgentsRouteToPath(route);
      if (path.replace(/^\/+/, "").split("?")[0] && route.key === "agents") return null;
      return { route, canonical };
    } catch { return null; }
  }, [path]);
  const address = routeHash("seed", params);
  useEffect(() => {
    if (location.hash === address && parsed && path !== parsed.canonical) updateParams({ r: parsed.canonical || null }, "replace");
  }, [address, path, parsed]);
  useRouteTitle(parsed ? undefined : "Page not found · Seed");
  if (!parsed) return <section className="p-6"><h1>Page not found</h1><p>This Seed link is not recognised.</p><button onClick={() => navigate("seed", { node: node || undefined })}>Open Seed agents</button></section>;
  const route = parsed.route;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {(targets.length > 1 || (node && !target)) && (
        <div className="hud-chrome flex items-center gap-2 border-b px-3 py-1 text-[11px] text-zinc-500" data-testid="seed-node-bar">
          <span className="hud-label">Seed agents on</span>
          <NodePicker value={node} onChange={(n) => navigate("seed", { node: n || undefined })} targets={targets} testId="seed-node" title="whose Seed identity and agents server" />
          {node && fleet && !target && <span className="text-amber-300" data-testid="seed-node-unknown">unknown machine {node}</span>}
        </div>
      )}
      <SeedAgentsEmbed
        onLocked={onLocked}
        node={node}
        route={route}
        title={seedRouteTitle(route)}
        onRouteChange={(_next, mode, r) => {
          navigate("seed", { ...(r ? { r } : {}), node: node || undefined }, mode);
        }}
      />
    </div>
  );
}

function seedRouteTitle(route: SeedAgentsRoute): string {
  switch (route.key) {
    case "agents":
    case "agent-server": return seedListTitle(route);
    case "agent-session": return `${route.sessionId} · Seed session`;
    case "agent-run": return `${route.runId} · Seed run`;
    case "agent": return `${route.memoryPath || route.triggerId || route.tab || "sessions"} · ${route.agentId} · Seed`;
  }
}

type RouteChange = (route: SeedAgentsRoute, mode: "push" | "replace", path: string) => void;

/** The agents UI at one route, for other views to embed (Sessions shows Seed sessions with it). */
type EmbedProps = {
  route: SeedAgentsRoute;
  onRouteChange?: RouteChange;
  node?: string;
  title?: string;
  routeUrl?: (next: SeedAgentsRoute) => string | undefined;
  onLocked?: () => void;
};

export function SeedAgentsEmbed(props: EmbedProps) {
  return props.node ? <PairedSeed key={props.node} {...props} node={props.node} /> : <SeedContent {...props} />;
}

function PairedSeed(props: EmbedProps & { node: string }) {
  const { fleet, error, unauthorized, refresh } = useFleet();
  const peer = fleet?.nodes.find(n => n.id === props.node);
  const ready = !!peer?.online && !error;
  const previous = useRef<EmbedProps | null>(null);
  // A temporary outage shouldn't discard an open composer's draft. Keep its
  // last route until the node can accept the new link. Unpairing releases it.
  if (ready) previous.current = props;
  else if (unauthorized || fleet && !peer) previous.current = null;
  const content = ready ? props : previous.current;
  const state = error ? "Machine list unavailable" : !fleet ? "Reading machines" : !peer ? "Machine not found" : "Machine offline";
  useRouteTitle(ready ? undefined : `${state} · Seed · ${peer?.name || props.node}`);
  useEffect(() => { if (unauthorized) props.onLocked?.(); }, [unauthorized, props.onLocked]);
  return <>
    {!ready && <div role={fleet || error ? "alert" : "status"} className="m-4 hud-card p-4 text-sm">
      <p>{state} · {peer?.name || props.node}</p>
      {error && <p className="mt-1 text-zinc-400">{error}</p>}
      {(fleet || error) && <button onClick={refresh} className="hud-badge mt-3 min-h-11 px-3">Retry reading machines</button>}
    </div>}
    {content && <div className={ready ? "flex min-h-0 flex-1 flex-col" : "hidden"} inert={!ready}>
      <SeedContent {...content} title={ready ? props.title : undefined}
        onRouteChange={ready ? props.onRouteChange : undefined} onLocked={ready ? props.onLocked : undefined} />
    </div>}
  </>;
}

function SeedContent({ route, onRouteChange, node = "", title, routeUrl, onLocked }: EmbedProps) {
  const { host, session, error, retry } = useSeedAgentsHost(node, onLocked);
  const status = error instanceof ApiError ? error.status : undefined;
  const linkHost = useMemo(() => host && ({
    ...host,
    routeUrl: (next: SeedAgentsRoute) => {
      const supplied = routeUrl?.(next);
      if (supplied) return supplied;
      const canonical = next.key !== "agents" && next.key !== "agent-server" &&
        next.serverUrl?.replace(/\/+$/, "") === host.serverUrl.replace(/\/+$/, "")
        ? { ...next, serverUrl: undefined } : next;
      return new URL(seedHash(seedAgentsRouteToPath(canonical), node), location.href).href;
    },
  }), [host, node, routeUrl]);
  const read = useSeedReadOutcome(linkHost, route);
  useRouteTitle(title ? error ? status === 403 ? `Access denied · Seed${node ? " · " + nodeName(node) : ""}` : "Seed agents unavailable"
    : host && session && !session.available ? "Seed identity unavailable"
    : host && session && !session.reachable ? "Seed server unavailable"
    : read.title ? `${read.title}${node ? ` · ${nodeName(node)}` : ""}` : title : undefined);
  if (error) {
    return (
      <div className="m-4 hud-card p-4 text-sm" role="alert">
        <div className="hud-label neon-red">{status === 403 ? "Access denied" : "Seed agents unavailable"}</div>
        <p className="mt-2 text-zinc-400">{error.message}</p>
        <button className="hud-badge mt-3 px-3 py-1 neon" onClick={retry}>Retry</button>
      </div>
    );
  }
  if (!host || !session) return <div className="p-6 text-xs text-zinc-500" role="status">Connecting to Seed agents…</div>;
  return (
    <div className="seed-agents-host flex h-full min-h-0 flex-1 flex-col" data-testid="seed-agents">
      {!session.available && (
        <div className="border-b border-amber-500/30 bg-amber-500/5 px-4 py-2 text-xs text-amber-300">
          This node cannot sign for Seed ({session.error ?? "no identity"}). Configure <code>seed.identity</code> in Cyberdeck's config.
        </div>
      )}
      {session.available && !session.reachable && (
        <div className="border-b border-amber-500/30 bg-amber-500/5 px-4 py-2 text-xs text-amber-300">
          The agents server at {session.agentsUrl} is not answering.
        </div>
      )}
      <SeedAgentsProvider
        host={read.host || host}
        route={route}
        onRouteChange={onRouteChange && ((next, mode) => onRouteChange(next, mode, seedAgentsRouteToPath(next)))}
        openRouteInNewWindow={(next) => window.open(seedHash(seedAgentsRouteToPath(next), node), "_blank", "noopener")}
      >
        <SeedAgentsView className="min-h-0 flex-1 overflow-auto" />
      </SeedAgentsProvider>
    </div>
  );
}
