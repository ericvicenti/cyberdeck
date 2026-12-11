import { useEffect, useRef, useState } from "react";
import { ApiError, readPrivateNode } from "./api";

export type AgentSession = {
  host: string; tool: "cc" | "cx" | "chatgpt" | "claude-web"; id: string;
  title: string; cwd: string; updated: string; project?: string | null; url?: string;
};
const sources = [
  { name: "Deck", path: "/api/control/sessions", tools: ["cc", "cx"] },
  { name: "ChatGPT", path: "/api/cloud/chatgpt/conversations", tools: ["chatgpt"] },
  { name: "Claude", path: "/api/cloud/claude/conversations", tools: ["claude-web"] },
];

function sessionRows(value: unknown, tools: string[]): value is AgentSession[] {
  return Array.isArray(value) && value.every(row => row && tools.includes(row.tool) &&
    ["id", "title", "updated", "host", "cwd"].every(key => typeof row[key] === "string"));
}

// Read the selected indexes once. Host, tool, page and free-text controls filter
// these records locally. In particular, search words never become Deck CLI arguments.
export function useAgentSessions(node: string | undefined, tool: string, onLocked: () => void) {
  const family = tool === "cloud" ? "cloud" : tool ? "deck" : "all";
  const owner = JSON.stringify([node, family]);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ owner: string; rows: AgentSession[]; errors: string[] }>();
  const lock = useRef(onLocked);
  lock.current = onLocked;
  useEffect(() => {
    if (node === undefined) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    const indexes = sources.filter(source => family === "all" || (family === "deck") === (source.name === "Deck"));
    const load = async () => {
      const results = await Promise.all(indexes.map(async source => {
        try {
          const rows = await readPrivateNode<unknown>(node, source.path, signal);
          if (!sessionRows(rows, source.tools)) throw new Error("Invalid session index");
          return { rows, error: "" };
        } catch (e) {
          if (!controller.signal.aborted && e instanceof ApiError && e.status === 401) lock.current();
          const denied = e instanceof ApiError && (e.status === 401 || e.status === 403);
          return { rows: [], error: source.name + (denied ? " access denied" : " index unavailable") };
        }
      }));
      if (!controller.signal.aborted) {
        const rows = results.flatMap(result => result.rows);
        rows.sort((a,b) => b.updated.localeCompare(a.updated) || a.host.localeCompare(b.host) ||
          a.tool.localeCompare(b.tool) || a.id.localeCompare(b.id));
        setRead({ owner, rows, errors: results.map(result => result.error).filter(Boolean) });
      }
    };
    void load();
    return () => controller.abort();
  }, [node, family, owner, attempt]);
  return { result: node !== undefined && read?.owner === owner ? read : undefined, retry: () => setAttempt(n => n + 1) };
}

export function matchesSession(row: AgentSession, host: string, tool: string, needle: string) {
  if (host && row.host !== host) return false;
  if (tool === "cc" || tool === "cx") {
    if (row.tool !== tool) return false;
  }
  const fields = row.tool === "cc" || row.tool === "cx" ? [row.title, row.cwd, row.project, row.id] : [row.title, row.id];
  return !needle || fields.join(" ").toLowerCase().includes(needle);
}
