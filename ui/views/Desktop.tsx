/// <reference types="novnc__novnc" />
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Guacamole from "guacamole-common-js";
import RFB from "@novnc/novnc/lib/rfb";
import { releaseCapture } from "@novnc/novnc/lib/util/events";
import { ApiError, readPrivateNode, desktopWsUrl, navigate, routeNode } from "../lib/api";
import { useFleet, type Target } from "../lib/fleet";
import { NodePicker } from "../components/NodePicker";
import { readRoute, useRouteTitle } from "../lib/navigation";

type Status = {
  host: string;
  platform: string;
  backend: "rdp" | "vnc";
  ready: boolean;
  message: string;
};

/** Interactive physical desktop of one Cyberdeck host: the machine is in the URL (`?node=`) and picked in the header. */
export function Desktop({ params, visible, onLocked }: { params: URLSearchParams; visible: boolean; onLocked: () => void }) {
  const node = routeNode(params);
  const { fleet, targets, error, unauthorized, refresh } = useFleet();
  const [retained, setRetained] = useState<string[]>([]);
  const retain = useCallback((id: string, active: boolean) => {
    setRetained(previous => previous.includes(id) === active ? previous : active ? [...previous, id] : previous.filter(item => item !== id));
  }, []);
  const target = targets.find(item => item.id === node);
  const problem = !node ? undefined : !fleet ? (error ? "Machine list unavailable" : "Loading machine")
    : !target ? "Machine not paired" : !target.online && !retained.includes(node) ? "Machine offline" : undefined;
  useRouteTitle(visible && problem ? `${problem} · Desktop · ${target?.name || node}` : undefined);
  useEffect(() => {
    if (visible && unauthorized) onLocked();
  }, [visible, unauthorized, onLocked]);
  // Drop owners that were unpaired or signed out. A live connection can
  // outlast an inaccurate offline heartbeat and remains usable on return.
  useEffect(() => {
    setRetained(previous => {
      const next = previous.filter(id => !unauthorized && (!id || !fleet || fleet.nodes.some(peer => peer.id === id)));
      return next.length === previous.length ? previous : next;
    });
  }, [unauthorized, fleet]);
  const owners = new Set(retained.filter(id => !id || !fleet || targets.some(t => t.id === id)));
  if (visible && !problem) owners.add(node);
  return <>
    {visible && problem && <section className="space-y-3 p-4">
      <NodePicker value={node} onChange={changeMachine} targets={targets} testId="desktop-node" />
      <p role={problem === "Loading machine" ? "status" : "alert"}>{problem} · {target?.name || node}</p>
      {problem !== "Loading machine" && <button className="underline" onClick={refresh}>Retry machine list</button>}
    </section>}
    {!unauthorized && [...owners].map(id => {
      const active = visible && id === node && !problem;
      return <div key={id} hidden={!active} inert={!active} aria-hidden={!active} className={active ? "h-full" : "hidden"}>
        <DesktopClient node={id} targets={targets} visible={active} retain={retain} onLocked={onLocked} />
      </div>;
    })}
  </>;
}

function changeMachine(node: string) {
  navigate("desktop", { node: node || undefined });
}

function DesktopClient({ node, targets, visible, retain, onLocked }: {
  node: string; targets: Target[]; visible: boolean; retain: (node: string, active: boolean) => void; onLocked: () => void;
}) {
  const target = targets.find(item => item.id === node);
  const ownerVisible = useRef(visible);
  ownerVisible.current = visible;
  const ownsInput = () => {
    const route = readRoute();
    return ownerVisible.current && route.view === "desktop" && routeNode(route.params) === node;
  };
  const lock = useRef(onLocked);
  lock.current = onLocked;
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [session, setSession] = useState(0);
  const [credentials, setCredentials] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [text, setText] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const client = useRef<Guacamole.Client | null>(null);
  const vnc = useRef<RFB | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [readError, setReadError] = useState<Error>();
  useEffect(() => {
    if (!visible || session) return;
    const controller = new AbortController();
    setReadError(undefined);
    setStatus(null);
    readPrivateNode<Status>(node, "/api/desktop/status", controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (!result || typeof result.host !== "string" || !result.host || typeof result.platform !== "string" ||
          !["vnc", "rdp"].includes(result.backend) || typeof result.ready !== "boolean" || typeof result.message !== "string")
        throw new Error("The machine returned an invalid desktop status.");
      setStatus(result);
    }).catch(error => {
      if (controller.signal.aborted || !ownsInput()) return;
      if (error instanceof ApiError && error.status === 401) lock.current();
      else setReadError(error instanceof Error ? error : new Error(String(error)));
    });
    return () => controller.abort();
  }, [node, visible, session, attempt]);
  const inputRelease = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    if (!visible) {
      inputRelease.current();
      setPassword("");
    }
    if (vnc.current) {
      vnc.current.viewOnly = !visible;
      vnc.current.focusOnClick = visible;
    }
  }, [visible]);
  const title = readError ? readError instanceof ApiError && readError.status === 403 ? "Access denied" : "Unavailable"
    : error ? "Connection error" : credentials ? "Sign in" : connected ? "Connected" : connecting ? "Connecting"
    : !status ? "Checking connection" : !status.ready ? "Set up sharing" : undefined;
  useRouteTitle(visible && title ? `${title} · Desktop${node ? " · " + (target?.name || node) : ""}` : undefined);
  useEffect(() => {
    if (!session || !status || !screen.current || !viewport.current) return;
    let alive = true;
    const events = new AbortController();
    let resize: ResizeObserver | undefined;
    let keyboard: Guacamole.Keyboard | undefined;
    let disconnect: () => void;
    const container = screen.current;
    const frame = viewport.current;
    container.replaceChildren();
    setConnecting(true);
    setConnected(false);
    setError("");
    setCredentials(false);
    if (status.backend === "vnc" && !window.isSecureContext) {
      setConnecting(false);
      setError(
        "Mac sign-in needs HTTPS or localhost. Open Cyberdeck through its private HTTPS address or SSH tunnel.",
      );
      setSession(0);
      retain(node, false);
      return;
    }
    const url = new URL(desktopWsUrl({
      width: String(Math.round(frame.clientWidth)),
      height: String(Math.round(frame.clientHeight)),
    }, node));
    let firstFrame = true;
    const up = () => {
      if (alive) {
        setConnecting(false);
        setCredentials(false);
        setConnected(true);
        if (firstFrame && ownsInput()) container.focus();
        firstFrame = false;
      }
    };
    const down = (message: string) => {
      if (alive) {
        setConnecting(false);
        setConnected(false);
        setCredentials(false);
        setPassword("");
        setError((previous) => previous || message);
        setSession(0);
        retain(node, false);
      }
    };
    if (status.backend === "vnc") {
      const rfb = new RFB(container, url.toString());
      vnc.current = rfb;
      rfb.viewOnly = !ownsInput();
      rfb.focusOnClick = ownsInput();
      // noVNC turns off outgoing input before ungrabbing its keyboard in
      // viewOnly mode. Release held inputs through the canvas first.
      const keys = new Map<string, KeyboardEvent>();
      const buttons = new Map<number, MouseEvent>();
      const listen = {capture:true, signal:events.signal};
      container.addEventListener("keydown", event => keys.set(event.code, event), listen);
      container.addEventListener("keyup", event => keys.delete(event.code), listen);
      container.addEventListener("mousedown", event => buttons.set(event.button, event), listen);
      container.addEventListener("mouseup", event => buttons.delete(event.button), listen);
      inputRelease.current = () => {
        for (const event of keys.values()) {
          event.target?.dispatchEvent(new KeyboardEvent("keyup", {key:event.key, code:event.code, location:event.location, bubbles:true}));
        }
        for (const event of buttons.values()) {
          event.target?.dispatchEvent(new MouseEvent("mouseup", {button:event.button, clientX:event.clientX, clientY:event.clientY, bubbles:true}));
        }
        const captured = (document as Document & {captureElement?: Element}).captureElement;
        if (captured && container.contains(captured)) releaseCapture();
        keys.clear(); buttons.clear();
        rfb.blur();
      };
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.addEventListener("connect", up);
      rfb.addEventListener("disconnect", (event) =>
        down(
          event.detail.clean
            ? "Disconnected"
            : "Screen Sharing disconnected. Check that it is enabled and your login is allowed.",
        ),
      );
      rfb.addEventListener("credentialsrequired", () => {
        if (alive) setCredentials(true);
      });
      rfb.addEventListener("securityfailure", () =>
        down(
          "Screen Sharing rejected the login. Check your Mac username and password.",
        ),
      );
      disconnect = () => rfb.disconnect();
    } else {
      const tunnel = new Guacamole.WebSocketTunnel(url.origin + url.pathname);
      const guac = new Guacamole.Client(tunnel);
      client.current = guac;
      const display = guac.getDisplay();
      container.appendChild(display.getElement());
      const scale = () => {
        if (ownsInput() && display.getWidth() && display.getHeight())
          display.scale(
            Math.min(
              frame.clientWidth / display.getWidth(),
              frame.clientHeight / display.getHeight(),
              1,
            ),
          );
      };
      resize = new ResizeObserver(scale);
      resize.observe(frame);
      display.onresize = () => {
        scale();
        if (display.getWidth() && display.getHeight()) up();
      };
      guac.onstatechange = (state) => {
        if (state === 5) down("Disconnected");
      };
      guac.onerror = (e) => down(e.message || "Desktop connection failed");
      tunnel.onerror = (e) =>
        down(e.message || "Desktop service is unavailable");
      const mouse = new Guacamole.Mouse(display.getElement());
      const touch = new Guacamole.Mouse.Touchscreen(display.getElement());
      let heldMouse: Guacamole.Mouse.State | undefined;
      for (const input of [mouse, touch])
        input.onEach(["mousedown", "mousemove", "mouseup"], (event: any) => {
          if (!ownsInput()) return;
          heldMouse = event.state.left || event.state.middle || event.state.right ? event.state : undefined;
          container.focus();
          guac.sendMouseState(event.state, true);
        });
      keyboard = new Guacamole.Keyboard(container);
      const heldKeys = new Set<number>();
      keyboard.onkeydown = (key) => {
        if (ownsInput()) { heldKeys.add(key); guac.sendKeyEvent(1, key); }
        return false;
      };
      keyboard.onkeyup = (key) => { if (heldKeys.delete(key)) guac.sendKeyEvent(0, key); };
      inputRelease.current = () => {
        keyboard?.reset();
        if (!heldMouse) return;
        guac.sendMouseState(new Guacamole.Mouse.State(heldMouse.x, heldMouse.y, false, false, false, false, false), true);
        heldMouse = undefined;
      };
      container.onblur = inputRelease.current;
      disconnect = () => guac.disconnect();
      guac.connect(url.search.slice(1));
    }
    // Release against the still-visible canvas before React hides the owner.
    window.addEventListener("hashchange", () => { if (!ownsInput()) inputRelease.current(); }, {capture:true, signal:events.signal});
    return () => {
      alive = false;
      inputRelease.current();
      inputRelease.current = () => {};
      events.abort();
      resize?.disconnect();
      disconnect();
      container.onblur = null;
      container.replaceChildren();
      client.current = null;
      vnc.current = null;
    };
  }, [session]);
  const key = (keysym: number, code?: string) => {
    if (!ownsInput()) return;
    client.current?.sendKeyEvent(1, keysym);
    client.current?.sendKeyEvent(0, keysym);
    vnc.current?.sendKey(keysym, code ?? null);
  };
  const typeText = () => {
    for (const char of text) {
      const point = char.codePointAt(0)!;
      key(char === "\n" ? 0xff0d : point <= 0xff ? point : 0x01000000 | point);
    }
    setText("");
    screen.current?.focus();
  };
  return (
    <section
      className="flex h-full min-h-96 flex-col bg-zinc-950 text-zinc-200"
      aria-label="Remote desktop"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-zinc-800 px-5 py-4">
        <div className="mr-auto">
          <h1 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            Desktop{" "}
            {targets.length > 1 || (node && !target) ? (
              <NodePicker value={node} onChange={changeMachine} targets={targets} testId="desktop-node" title="which machine's desktop" />
            ) : null}
            <span className="text-zinc-500">/ {status?.host ?? (target?.name ?? "…")}</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-500">
            The host’s screen, keyboard and mouse
          </p>
        </div>
        <span
          role="status"
          className={`text-xs ${
            connected ? "text-emerald-400" : "text-zinc-400"
          }`}
        >
          {connected
            ? "● Connected"
            : connecting
              ? "Connecting…"
              : "Disconnected"}
        </span>
        {connected || connecting ? (
          <button
            className="rounded border border-zinc-700 px-3 py-2 text-xs"
            onClick={() => {
              retain(node, false);
              setSession(0);
              setConnecting(false);
              setConnected(false);
              setCredentials(false);
              setPassword("");
            }}
          >
            Disconnect
          </button>
        ) : (
          <button
            disabled={!status?.ready}
            className="rounded bg-emerald-400 px-4 py-2 text-xs font-semibold text-zinc-950 disabled:opacity-30"
            onClick={() => { retain(node, true); setSession(n => n + 1); }}
          >
            Connect
          </button>
        )}
        <button
          className="rounded border border-zinc-700 px-3 py-2 text-xs"
          onClick={() => {
            void viewport.current
              ?.requestFullscreen()
              .catch(() =>
                setError("Fullscreen is unavailable in this browser."),
              );
          }}
        >
          Fullscreen
        </button>
      </header>
      {(readError || error) && (
        <p
          role="alert"
          className="border-b border-amber-900 bg-amber-950/30 px-5 py-3 text-sm text-amber-200"
        >
          {readError?.message || error}
        </p>
      )}
      <div
        ref={viewport}
        className="relative flex min-h-80 flex-1 items-center justify-center overflow-hidden bg-black"
      >
        <div
          ref={screen}
          tabIndex={0}
          aria-label="Host screen — click to control"
          className="max-h-full max-w-full outline-none"
          style={{
            touchAction: "none",
            ...(status?.backend === "vnc"
              ? { width: "100%", height: "100%" }
              : {}),
          }}
        />
        {!session && (
          <div className="absolute max-w-lg px-8 text-center">
            <div className="mb-4 text-5xl text-zinc-700" aria-hidden>
              ▣
            </div>
            <h2 className="text-xl font-medium">
              {readError ? "Desktop unavailable" : !status ? "Checking the host…" : status.ready ? `${status.host} is ready` : "Set up desktop sharing"}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">
              {status?.ready
                ? "Connect to see the live desktop. Click the screen to use your keyboard; touch to point and scroll."
                 : status?.message}
            </p>
            <button
              className="mt-5 text-sm text-emerald-400 underline underline-offset-4"
              onClick={() => { setError(""); setAttempt(previous => previous + 1); }}
            >
              Check connection
            </button>
          </div>
        )}
        {credentials && (
          <form
            className="absolute w-80 rounded-xl border border-zinc-700 bg-zinc-900 p-6 shadow-xl"
            onSubmit={(e) => {
              e.preventDefault();
              vnc.current?.sendCredentials({ username, password, target: "" });
              setPassword("");
              setCredentials(false);
            }}
          >
            <h2 className="mb-4 font-semibold">Sign in to {status?.host}</h2>
            <label className="block text-xs text-zinc-400">
              Mac username
              <input
                autoComplete="username"
                className="my-2 w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-sm text-white"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label className="block text-xs text-zinc-400">
              Password
              <input
                type="password"
                autoComplete="current-password"
                className="my-2 w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-sm text-white"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="mt-2 w-full rounded bg-emerald-400 p-2 text-sm font-semibold text-zinc-950">
              Sign in
            </button>
            <p className="mt-3 text-xs text-zinc-500">
              Used for this connection only.
            </p>
          </form>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-zinc-800 px-4 py-3">
        <span className="mr-2 text-xs text-zinc-500">Send key</span>
        {[
          ["Esc", 0xff1b, "Escape"],
          ["Tab", 0xff09, "Tab"],
          ["Enter", 0xff0d, "Enter"],
          [status?.platform === "darwin" ? "⌘" : "Super", 0xffeb, "MetaLeft"],
        ].map(([label, value, code]) => (
          <button
            key={label}
            disabled={!connected}
            className="rounded border border-zinc-800 px-3 py-1 text-xs disabled:opacity-30"
            onClick={() => key(Number(value), String(code))}
          >
            {label}
          </button>
        ))}
        <form
          className="ml-auto flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            typeText();
          }}
        >
          <input
            aria-label="Text to type on host"
            placeholder="Type on host…"
            disabled={!connected}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 rounded border border-zinc-800 bg-zinc-900 px-3 py-1 text-xs"
          />
          <button
            disabled={!connected || !text}
            className="text-xs text-emerald-400 disabled:opacity-30"
          >
            Send
          </button>
        </form>
      </footer>
    </section>
  );
}
