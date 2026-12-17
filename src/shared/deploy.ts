// Fleet-wide deploy state as one spoken sentence. The Home page's Deploy widget shows the same
// information row-by-row; this sentence is what the Seed voice agent reads back when Eric asks
// "how's deploy?". Pure (clock is a parameter) so tests can freeze `now`.

/** What a node's `/api/deploy` returns, a serialized copy of dashboard.ts's `DeployState`. */
export type DeployState = {
  commit: string;
  head: string | null;
  behind: number;
  ahead: number;
  updating: boolean;
  error?: string;
  lastAttempt?: { at: number; ok: boolean; detail: string };
  checkedAt: number;
};

/** One machine's answer: either its deploy state, or the reason we did not get one. */
export type FleetDeployRow = {
  host: string;
  via: "self" | "cyberdeck";
  deploy?: DeployState;
  /** Set when the peer did not answer at all; `deploy.error` is set when the git fetch failed. */
  error?: string;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listOf = (items: string[], max = 4) =>
  items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} and ${items.length - max} more`;

/** Duration in words, for a "stuck X" phrase: "37 minutes", "4 hours", "3 days". */
export function fmtDuration(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 2) return "under 2 minutes";
  if (m < 90) return `${m} minutes`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hours`;
  return `${Math.round(h / 24)} days`;
}

/**
 * One spoken sentence across the fleet. Diverged (behind + ahead) is called out first because
 * the auto-updater's ff-pull cannot converge it; ahead-only is next (local commits no other
 * machine has); behind is quieter (the hourly updater will catch up). A node answering with its
 * own `error` stays in `unreachable`; the counts match the Deploy widget's row tones.
 */
export function deploySentence(rows: FleetDeployRow[], now: number = Date.now()): string {
  const diverged: Array<{ host: string; d: DeployState }> = [];
  const ahead: Array<{ host: string; d: DeployState }> = [];
  const behind: Array<{ host: string; d: DeployState }> = [];
  const pending: string[] = [];
  const updating: string[] = [];
  const unreachable: string[] = [];
  const ok: Array<{ host: string; d: DeployState }> = [];
  for (const r of rows) {
    if (!r.deploy || r.error) { unreachable.push(r.host); continue; }
    const d = r.deploy;
    if (d.error) { unreachable.push(r.host); continue; }
    if (d.updating) { updating.push(r.host); continue; }
    if (d.behind > 0 && d.ahead > 0) diverged.push({ host: r.host, d });
    else if (d.ahead > 0) ahead.push({ host: r.host, d });
    else if (d.behind > 0) behind.push({ host: r.host, d });
    else if (d.head && d.head !== d.commit) pending.push(r.host);
    else ok.push({ host: r.host, d });
  }
  if (!diverged.length && !ahead.length && !behind.length && !pending.length && !updating.length && !unreachable.length) {
    const commits = [...new Set(ok.map((b) => b.d.commit))];
    const suffix = commits.length === 1 ? ` at ${commits[0]}` : "";
    return `All ${plural(ok.length, "machine")} up to date${suffix}.`;
  }
  const parts: string[] = [];
  for (const b of diverged) {
    const stuck = b.d.lastAttempt && !b.d.lastAttempt.ok ? `, stuck ${fmtDuration(now - b.d.lastAttempt.at)}` : "";
    parts.push(`${b.host} diverged (${b.d.ahead} ahead, ${b.d.behind} behind${stuck})`);
  }
  for (const b of ahead) parts.push(`${b.host} has ${plural(b.d.ahead, "commit")} not on origin`);
  if (behind.length) {
    // A behind node usually catches up within the hour; one whose last auto-update failed in the
    // last day will not (the 12-07..17 overlay freeze read as a quiet "13 behind" everywhere).
    const failing = (d: DeployState) => !!d.lastAttempt && !d.lastAttempt.ok && now - d.lastAttempt.at < 24 * 3_600_000;
    const labels = behind.map((b) => `${b.host} (${b.d.behind} behind${failing(b.d) ? ", auto-update failing" : ""})`);
    parts.push(`${listOf(labels)} behind origin`);
  }
  if (pending.length) parts.push(`${listOf(pending)} ready to deploy on restart`);
  if (updating.length) parts.push(`${listOf(updating)} updating`);
  if (unreachable.length) parts.push(`${plural(unreachable.length, "node")} unreachable (${listOf(unreachable)})`);
  const okTail = ok.length ? `; ${plural(ok.length, "other")} up to date` : "";
  return `${parts.join("; ")}${okTail}.`;
}
