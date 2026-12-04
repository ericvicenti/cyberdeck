import { registerMusicRoutes } from "./api/music";
import { registerMusicVisualizerRoutes } from "./api/music-visualizer";
import { Steam, registerSteamRoutes } from "./api/steam";
import { registerVaultDownloadRoutes } from "./api/vault-download";
import { registerVaultRomRoutes } from "./api/vault-roms";
import { registerVimmRoutes } from "./api/vimm";
import { Games, registerGameRoutes } from "./api/games";
import { registerDesktopRoutes } from "./api/desktop";
import { registerKioskRoutes } from "./api/kiosk";
import { registerAudioRoutes, audioBackend, type AudioBackend } from "./api/audio";
import { Hono } from "hono";
import { createBunWebSocket } from "hono/bun";
import { serveStatic } from "hono/bun";
import { join } from "path";
import type { Database } from "bun:sqlite";
import { saveConfigPatch, seedConfig, seedProfileNames, type CyberdeckConfig, voiceHub } from "./config";
import { getConnInfo } from "hono/bun";
import { Tailscale, isLoopback, isTailscaleIp } from "./tailscale";
import { bus } from "./events";
import { runScan, isScanRunning } from "./indexer/scan";
import { clearJunkCache } from "./indexer/du";
import { runDataScan, isDataScanRunning } from "./indexer/data";
import type { RepoRow } from "./db";
import { registerFsRoutes } from "./api/fs";
import { registerSeedAgentsRoutes, seedAgentsCookieAuth } from "./api/seed-agents";
import { createTermHandlers } from "./api/term";
import { registerFleetRoutes, type NodeRow } from "./api/fleet";
import { registerMediaRoutes, cleanupHlsCache } from "./api/media";
import { registerControlRoutes } from "./api/control";
import { registerCmuxRoutes } from "./api/cmux";
import { registerMcpRoutes } from "./api/mcp";
import { registerCaseworkRoutes } from "./api/casework";
import { createVoiceRelay, registerVoiceRoutes, voiceSummary } from "./api/voice";
import { SeedBridge, SeedError } from "./seed";
import { nodeStatus } from "./status";
import { registerSessionRoutes, parseLastJson } from "./api/sessions";
import { registerNetworkRoutes } from "./api/network";
import { registerDashboardRoutes } from "./api/dashboard";
import { registerIonRoutes } from "./api/ion";
import { registerDecisionRoutes } from "./api/decisions";
import { registerBrowserRoutes } from "./api/browser";
import { registerCloudRoutes } from "./api/cloud";
import { browsers } from "./browser";
import { CloudArchive } from "./cloud";
import { CYBERDECK_HOME } from "./config";
import { SessionManager } from "./sessions";
import { currentCommit, checkForUpdate, applyUpdate, setUpdateGuard } from "./updater";

const UI_DIST = join(import.meta.dir, "../../dist/ui");
export const VERSION = "0.4.0";

// "casework" = the Casework Desk app's pairing key: scoped to the routes the app needs (api/casework.ts).
/** `seed`: the Seed agents UI proxy cookie, honored only on the proxy paths (see api/seed-agents.ts). */
export type AuthInfo = { method: "token" | "tailscale" | "casework" | "seed"; login?: string; node?: string };
export type ServerOptions = {
  /** Override peer-address lookup (tests inject tailnet/LAN addresses). Default: Bun's server.requestIP. */
  requestIp?: (c: { req: { raw: Request } }) => string | null;
  /** Override the LAN twin of a call server url (tests make the hub hand out a `lanUrl` without a real LAN). */
  voiceLanUrl?: (url: string) => string | null;
  tailscale?: Tailscale;
  /** Write a detected owner into config.json (default true; tests turn it off). */
  persistOwner?: boolean;
  /** Casework Desk: where experience .tsx files live (default repo `casework/`) and a fixed pairing key (tests). */
  caseworkExperiencesDir?: string;
  caseworkKey?: string;
  /** Start the periodic Cloud AI archive sync (default true; tests turn it off). */
  cloudSync?: boolean;
  /** Seed bridge overrides (tests): where seed.json lives, which companion.json to adopt, which runtime.json holds the voice token. */
  seed?: { home?: string; companionFile?: string; runtimeFile?: string };
  /** System volume backend (tests inject a fake; default: wpctl on Linux, osascript on macOS). */
  audio?: AudioBackend;
};

export function createServer(db: Database, cfg: CyberdeckConfig, token: string, nodeId = "stw-dev", opts: ServerOptions = {}) {
  cleanupHlsCache();
  const { upgradeWebSocket, websocket } = createBunWebSocket();
  const app = new Hono();
  app.onError((error, c) => {
    if (error instanceof SeedError) return c.json({ error: error.message }, error.status === 404 ? 404 : 502);
    console.error(error);
    return c.json({ error: "Internal server error" }, 500);
  });
  const ts = opts.tailscale ?? new Tailscale();

  // Node owner (tailscale login). Detected once when unset and persisted so a
  // later tailscale outage cannot widen access.
  let owner: string | null = cfg.tailscaleOwner ?? null;
  if (!owner) {
    ts.self().then((self) => {
      if (self?.login) {
        owner = cfg.tailscaleOwner = self.login;
        if (opts.persistOwner !== false) try { saveConfigPatch({ tailscaleOwner: owner }); } catch {}
        console.log(`tailscale owner: ${owner}`);
      }
    });
  }

  const peerIp = (c: { req: { raw: Request } }): string | null => {
    if (opts.requestIp) return opts.requestIp(c);
    try { return getConnInfo(c as any).remote.address ?? null; } catch { return null; }
  };
  const tokenOk = (c: { req: { header: (h: string) => string | undefined; query: (k: string) => string | undefined } }) =>
    c.req.header("authorization") === `Bearer ${token}` || c.req.query("token") === token;

  // Who authenticated a given request; filled by the /api/* middleware and read
  // by WebSocket upgrade handlers and the pairing route.
  const authByReq = new WeakMap<Request, AuthInfo>();
  const seenIdentities = new Set<string>();
  let casework: ReturnType<typeof registerCaseworkRoutes> | null = null; // assigned below; consulted at request time
  const authenticate = async (c: any): Promise<AuthInfo | null> => {
    if (tokenOk(c)) return { method: "token" };
    // The owner's own device stays fully trusted when it also carries the scoped Casework key (the app's
    // WebView stores it as the page token): the key narrows access for a holder who has nothing else, it
    // never downgrades the owner.
    const owned = await tailnetIdentity(c);
    if (owned) return owned;
    const bearer = (c.req.header("authorization") ?? "").replace(/^Bearer /, "");
    if (bearer && casework && casework.matches(bearer)) return { method: "casework" };
    if (seedAgentsCookieAuth(c.req.path, c.req.header("cookie"), token)) return { method: "seed" };
    return null;
  };
  const tailnetIdentity = async (c: any): Promise<AuthInfo | null> => {
    const ip = peerIp(c);
    if (!ip || !owner) return null;
    // `tailscale serve` (HTTPS front door) proxies from loopback and stamps the
    // verified tailnet identity on the request. Only honored from loopback,
    // where any process could already read the bearer token anyway.
    if (isLoopback(ip)) {
      const login = c.req.header("tailscale-user-login");
      if (!login || login !== owner) return null;
      const node = c.req.header("tailscale-user-name") ?? "";
      const key = `serve:${login}`;
      if (!seenIdentities.has(key)) { seenIdentities.add(key); console.log(`tailscale: trusting ${login} via tailscale serve`); }
      return { method: "tailscale", login, node };
    }
    if (!isTailscaleIp(ip)) return null;
    const id = await ts.whois(ip);
    if (!id || id.login !== owner) return null;
    const key = `${id.login}@${id.node}`;
    if (!seenIdentities.has(key)) { seenIdentities.add(key); console.log(`tailscale: trusting ${id.login} from ${id.node || ip}`); }
    return { method: "tailscale", login: id.login, node: id.node };
  };
  const authedViaTailscale = (c: { req: { raw: Request } }) => authByReq.get(c.req.raw)?.method === "tailscale";

  // Source-address gate: with bind "tailscale" only loopback and tailnet
  // addresses get anything at all, UI included.
  app.use("*", async (c, next) => {
    if (cfg.bind === "tailscale") {
      const ip = peerIp(c);
      if (ip && !isLoopback(ip) && !isTailscaleIp(ip)) return c.json({ error: "forbidden: not on the tailnet" }, 403);
    }
    await next();
  });

  app.use("/api/*", async (c, next) => {
    const auth = await authenticate(c);
    if (auth) authByReq.set(c.req.raw, auth);
    // whoami reports the outcome instead of enforcing it (the UI decides whether to show the token gate).
    if (c.req.path === "/api/auth/whoami") return next();
    // Pairing completion is called by a not-yet-trusted peer: gated by the
    // one-time code, or by the peer being the owner on the tailnet.
    if (c.req.path === "/api/fleet/pairing/complete") return next();
    // HLS segment requests come from <video> without headers; their ids are
    // unguessable (derived from the serving daemon's token). Also allow them
    // through the fleet proxy for remote playback.
    if (c.req.method === "GET" && /^\/api\/(nodes\/[^/]+\/proxy\/)?media\/hls\//.test(c.req.path)) return next();
    if (!auth) return c.json({ error: "unauthorized" }, 401);
    if (auth.method === "casework" && !(casework?.allows(c.req.method, c.req.path) ?? false)) return c.json({ error: "forbidden for the Casework pairing key" }, 403);
    await next();
  });

  app.get("/api/auth/whoami", (c) => {
    const a = authByReq.get(c.req.raw);
    return c.json(a ? { method: a.method, ...(a.login ? { login: a.login } : {}), ...(a.node ? { node: a.node } : {}) } : { method: "none" });
  });

  let commitCache = "";
  currentCommit().then((c) => (commitCache = c));

  const status = () => nodeStatus(db, cfg, { version: VERSION, commit: commitCache });
  app.get("/api/status", (c) => c.json(status()));

  // Self-update: ?check=1 reports drift from origin; otherwise pull, rebuild,
  // and restart (the supervisor relaunches us on the new code). Fleet peers
  // call this to keep each other current.
  app.post("/api/system/update", async (c) => {
    if (c.req.query("check")) return c.json(await checkForUpdate());
    if (!cfg.autoUpdate) return c.json({ error: "autoUpdate is disabled on this node" }, 403);
    const check = await checkForUpdate();
    if (check.error) return c.json({ ok: false, detail: check.error }, 502);
    if (check.behind === 0) return c.json({ ok: true, detail: "already up to date", commit: check.commit });
    return c.json(await applyUpdate());
  });

  app.get("/api/data", (c) => {
    const rows = db
      .query("SELECT * FROM data_dirs ORDER BY size_bytes DESC")
      .all() as Record<string, unknown>[];
    return c.json({ roots: cfg.dataRoots, dirs: rows });
  });

  app.get("/api/repos", (c) => {
    const rows = db.query("SELECT * FROM repos ORDER BY path").all() as RepoRow[];
    return c.json(
      rows.map((r) => ({
        ...r,
        remotes: JSON.parse(r.remotes),
        risk_reasons: JSON.parse(r.risk_reasons),
      }))
    );
  });

  app.post("/api/scan", (c) => {
    if (!isScanRunning()) {
      // An explicit scan re-measures junk sizes; automatic rescans reuse them.
      clearJunkCache();
      runScan(db, cfg).catch((err) => console.error("scan error:", err));
    }
    if (!isDataScanRunning()) {
      runDataScan(db, cfg).catch((err) => console.error("data scan error:", err));
    }
    return c.json({ started: true });
  });

  // Web applications configured on this machine plus the example apps that run in the Casework Desk app.
  registerVimmRoutes(app);
  registerVaultRomRoutes(app, (cfg as typeof cfg & { games?: { dir?: string } }).games?.dir);
  registerVaultDownloadRoutes(app);
  registerSteamRoutes(app, new Steam(cfg.nodeName));
  app.get("/api/applications", (c) => c.json({ applications: cfg.applications ?? [], casework: { apps: casework?.apps() ?? [], devices: casework?.devices() ?? [], kiosk: Boolean(cfg.kiosk?.enabled) } }));
  const kiosk = registerKioskRoutes(app, cfg, upgradeWebSocket, (c) => Boolean(authByReq.get(c.req.raw)));
  registerGameRoutes(app, new Games(cfg));
  registerMusicRoutes(app, db);
  registerMusicVisualizerRoutes(app);
  registerAudioRoutes(app, opts.audio ?? audioBackend());
  registerFsRoutes(app);
  registerMediaRoutes(app, token);
  registerFleetRoutes(app, db, cfg, nodeId, token, upgradeWebSocket, { tailscale: ts, authedViaTailscale });
  const control = registerControlRoutes(app, cfg);
  registerCmuxRoutes(app);
  const isFullAuth = (c: { req: { raw: Request } }) => { const m = authByReq.get(c.req.raw)?.method; return m === "token" || m === "tailscale"; };
  // Seed agents bridge: voice calls from the Casework app / web Desk go to a Seed agent (docs/VOICE.md).
  const seedCfg = seedConfig(cfg);
  const seed = new SeedBridge({ config: seedCfg, port: cfg.port, token, home: opts.seed?.home, companionFile: opts.seed?.companionFile ?? seedCfg.companionFile, runtimeFile: opts.seed?.runtimeFile ?? seedCfg.runtimeFile, roots: cfg.roots, fleetDir: cfg.fleetDir, nodeTools: cfg.mcp?.nodeTools !== false });
  // Further agents servers (`seed.profiles`, e.g. a hosted one): a bridge each, state in seed-<name>.json, reached with ?profile=<name>.
  const seedProfiles = new Map<string, SeedBridge>();
  for (const name of seedProfileNames(cfg)) {
    const pc = seedConfig(cfg, process.env, name);
    seedProfiles.set(name, new SeedBridge({ config: pc, port: cfg.port, token, home: opts.seed?.home, profile: name, companionFile: opts.seed?.companionFile ?? pc.companionFile, runtimeFile: opts.seed?.runtimeFile ?? pc.runtimeFile, roots: cfg.roots, fleetDir: cfg.fleetDir, nodeTools: cfg.mcp?.nodeTools !== false }));
  }
  // Voice is centralized on the hub (config voice.hub): every voice route relays to that paired node. Without
  // a hub, a node without a bridge relays to the first paired node that has one.
  const voiceRelay = createVoiceRelay(() => db.query("SELECT id, name, url, token, added_at, last_seen, probe_device FROM nodes ORDER BY last_seen DESC").all() as NodeRow[], undefined, { hub: voiceHub(cfg), self: cfg.nodeName, onSeen: (n) => db.query("UPDATE nodes SET last_seen = ? WHERE id = ?").run(Date.now(), n.id) });
  casework = registerCaseworkRoutes(app, { token, nodeName: cfg.nodeName, kiosk: cfg.kiosk?.enabled, upgradeWebSocket, isFullAuth, experiencesDir: opts.caseworkExperiencesDir, key: opts.caseworkKey, voice: () => voiceSummary(seed, voiceRelay), secureOrigin: () => ts.serveOrigin(cfg.port), seedBridge: cfg.casework });
  registerDesktopRoutes(app, cfg, upgradeWebSocket, isFullAuth);
  registerVoiceRoutes(app, seed, { isFullAuth, serveOrigin: (port) => ts.serveOrigin(port), relay: voiceRelay, profiles: seedProfiles, tailnet: () => ts.backend(), clientIp: peerIp, lanUrl: opts.voiceLanUrl });
  // Seed's own agents UI in the browser: signing stays here, requests reach the agents server through us.
  registerSeedAgentsRoutes(app, seed, { token, upgradeWebSocket, isFullAuth, getNode: (id) => db.query("SELECT * FROM nodes WHERE id = ?").get(id) as import("./api/fleet").NodeRow | null });
  registerDashboardRoutes(app, db, cfg);
  registerIonRoutes(app, control.fleetDir);
  const network = registerNetworkRoutes(app, db, cfg);
  registerMcpRoutes(app, db, cfg, control, { status, version: VERSION, kiosk, announce: (input) => seed.announce(input), control: (action) => seed.control(action), delegate: (task, title) => seed.delegate(task, title), delegateResult: (id) => seed.delegateResult(id) });

  // Live sessions (daemon-owned PTYs). tmux-backed ones survive restarts; a
  // self-update is deferred while plain pty sessions are still running.
  const sessions = new SessionManager(db);
  registerDecisionRoutes(app, control.fleetDir, sessions);
  sessions.recover().catch((err) => console.error("session recovery failed:", err));
  setUpdateGuard(() => { const n = sessions.fragileCount(); return n ? `${n} live session(s) would be killed` : null; });
  registerSessionRoutes(app, sessions, upgradeWebSocket, (c) => Boolean(authByReq.get(c.req.raw)), seed, {
    nodeName: cfg.nodeName,
    project: async (dir) => { if (!control.fleetDir()) return null; const r = await control.cli(["projects", "--for", dir, "--json"]); return r ? parseLastJson(r.out) : null; },
  });

  // Remote browser (persistent headless Chromium per profile) + the Cloud AI archive that drives it.
  registerBrowserRoutes(app, browsers, upgradeWebSocket, (c) => Boolean(authByReq.get(c.req.raw)));
  const cloud = new CloudArchive(browsers, cfg.fleetDir ?? join(CYBERDECK_HOME, "cloud-archive"));
  if (opts.cloudSync !== false) cloud.start();
  registerCloudRoutes(app, cloud);

  app.get(
    "/api/term",
    upgradeWebSocket((c) => {
      if (!authByReq.get(c.req.raw)) return {};
      return createTermHandlers(c.req.query("cwd")) as any;
    })
  );

  app.get(
    "/api/events",
    upgradeWebSocket((c) => {
      if (!authByReq.get(c.req.raw)) return {}; // no handlers; socket opens but receives nothing
      let unsub = () => {};
      return {
        onOpen(_ev, ws) {
          unsub = bus.subscribe((event) => ws.send(JSON.stringify(event)));
        },
        onClose() {
          unsub();
        },
      };
    })
  );

  // Hashed assets are immutable; HTML must revalidate so deploys (which
  // replace the asset hashes) never strand a stale index.html in a browser.
  app.use("/*", async (c, next) => {
    await next();
    if (c.req.path.startsWith("/assets/")) {
      c.header("cache-control", "public, max-age=31536000, immutable");
    } else if ((c.res.headers.get("content-type") ?? "").includes("text/html")) {
      c.header("cache-control", "no-cache");
    }
  });
  app.use("/*", serveStatic({ root: UI_DIST }));
  app.get("*", serveStatic({ path: join(UI_DIST, "index.html") }));

  return { fetch: app.fetch, websocket, sessions, network };
}
