import { originalControls, sidebars, scrollModes, spreads, findFlags } from "../lib/original-pdf";
import { useLayoutEffect, useRef } from "react";
import type { PDFViewer } from "pdfjs-dist/types/web/pdf_viewer";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { version } from "pdfjs-dist/package.json";
import { readRoute, routeHash, writeRoute } from "../lib/navigation";

declare const __ORIGINAL_PDF_MARKUP__: string;

// Firefox resolves CSP 'self' against about:srcdoc here. Explicitly name
// the dashboard's own packaged assets without allowing inline or remote
// scripts. Keep the iframe local even on portals that deny HTTP framing.
const viewerMarkup = __ORIGINAL_PDF_MARKUP__.replace(
  /<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i,
  policy => policy.replaceAll("'self'", `'self' ${location.origin}/assets/`),
);

type ViewerApplication = {
  initializedPromise: Promise<void>;
  pdfViewer: PDFViewer;
  eventBus: { on(event: string, handler: (event: Record<string, unknown>) => void): void };
  viewsManager: { visibleView: number; switchView(index: number, open: boolean): void };
  pdfDocumentProperties: { dialog: HTMLDialogElement; open(): Promise<void>; close(): void };
  findController: {
    selected: {pageIdx: number; matchIdx: number};
    restoreNavigationMatch(page: number, match: number): "selected" | "pending" | "missing";
  };
  findBar: {
    opened: boolean; bar: HTMLElement; findField: HTMLInputElement; open(): void; close(): void;
    caseSensitive: HTMLInputElement; entireWord: HTMLInputElement; highlightAll: HTMLInputElement;
    matchDiacritics: HTMLInputElement; dispatchEvent(type: string): void;
  };
  pagesCount: number;
  open(args: { data: Uint8Array; filename: string }): Promise<void>;
  _initializeAutoPrint(): void;
};
type ViewerWindow = Window & {
  PDFViewerApplication: ViewerApplication;
  PDFViewerApplicationOptions: { setAll(options: Record<string, unknown>): void };
};

export type OriginalStatus = { pages?: number; emptySidebars?: string[]; missingHit?: string; error?: string; password?: boolean };
const viewerZooms: Record<string, string> = { width:"page-width", fit:"page-fit", auto:"auto", actual:"page-actual" };
export function originalZoom(value: string | null) {
  if (value && Object.hasOwn(viewerZooms, value)) return value;
  const n = Number(value);
  return value && /^\d+(?:\.\d{1,2})?$/.test(value) && n >= 10 && n <= 2500 ? String(n) : "width";
}
type View = { params: URLSearchParams; visible: boolean; page: number; zoom: string; rotation: number };

/** A single local viewer document owns form and annotation edits. Only the
 * Cyberdeck window writes browser history, including on viewer toolbar input. */
export function OriginalPdfFrame({ source, name, onStatus, ...view }: View & {
  source: Blob; name: string; onStatus: (status: OriginalStatus) => void;
}) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const current = useRef(view);
  current.current = view;
  const restore = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    let app: ViewerApplication | undefined, initialized = false, userInput = false;
    let previous = "", scheduled = 0;
    const emptySidebars = new Set<string>();
    let editingSearch = "", searchInput = false;
    let pendingHit: {hash: string; page: number; occurrence: number; explicit: boolean} | undefined;
    let captureHit = false;
    const frame = iframe.current!;
    const bootTimeout = window.setTimeout(() => {
      if (!signal.aborted) onStatus({error:"Original PDF viewer did not start"});
    }, 20000);
    const active = () => current.current.visible && location.hash === routeHash("edit", current.current.params);
    const restoreHit = () => {
      const target = pendingHit;
      if (!target || !app || signal.aborted || !active() || target.hash !== location.hash) return;
      const result = app.findController.restoreNavigationMatch(target.page - 1, target.occurrence - 1);
      if (result === "pending") return;
      pendingHit = undefined;
      onStatus({pages:app.pagesCount, emptySidebars:[...emptySidebars],
        missingHit:result === "missing" && target.explicit ? target.hash : undefined});
    };
    const apply = () => {
      if (!initialized || !app || !active()) return;
      const hash = location.hash;
      if (hash === previous) return;
      userInput = false; editingSearch = ""; captureHit = false; pendingHit = undefined;
      cancelAnimationFrame(scheduled);
      previous = hash;
      const {page, zoom, rotation} = current.current, viewer = app.pdfViewer;
      if (page > app.pagesCount) return;
      const controls = originalControls(current.current.params);
      const scroll = scrollModes.indexOf(controls.get("scroll") || "");
      const spread = spreads.indexOf(controls.get("spread") || "");
      const sidebar = sidebars.indexOf(controls.get("sidebar") || "");
      if (viewer.scrollMode !== scroll) viewer.scrollMode = scroll;
      if (viewer.spreadMode !== spread) viewer.spreadMode = spread;
      if (app.viewsManager.visibleView !== sidebar) app.viewsManager.switchView(sidebar, true);
      const properties = app.pdfDocumentProperties;
      if (controls.has("properties") !== properties.dialog.open) {
        if (controls.has("properties")) void properties.open().catch(() => {});
        else properties.close();
      }
      const find = app.findBar, needle = controls.get("find");
      if (needle !== null) {
        if (!find.opened) find.open();
        const changed = find.findField.value !== needle || findFlags.some(flag => find[flag].checked !== controls.has(flag));
        if (changed) {
          find.findField.value = needle;
          for (const flag of findFlags) find[flag].checked = controls.has(flag);
          find.dispatchEvent("");
        }
      } else if (find.opened) find.close();
      const scale = viewerZooms[zoom] || String(Number(zoom) / 100);
      if (viewer.pagesRotation !== rotation) viewer.pagesRotation = rotation;
      if (viewer.currentScaleValue !== scale) viewer.currentScaleValue = scale;
      viewer.currentPageNumber = page;
      if (needle) {
        pendingHit = {hash, page, occurrence:Number(controls.get("hit") || 1), explicit:controls.has("hit")};
        queueMicrotask(restoreHit);
      }
    };
    restore.current = () => {
      if (active()) apply();
      else { userInput = false; previous = ""; cancelAnimationFrame(scheduled); }
    };
    const publish = () => {
      cancelAnimationFrame(scheduled);
      if (!initialized || !userInput || !active()) return;
      const owner = location.hash;
      scheduled = requestAnimationFrame(() => {
        if (signal.aborted || !userInput || !active() || owner !== location.hash || !app) return;
        const viewer = app.pdfViewer;
        const params = readRoute().params, page = viewer.currentPageNumber;
        const zoom = Object.keys(viewerZooms).find(key => viewerZooms[key] === viewer.currentScaleValue) ||
          String(Math.round(viewer.currentScale * 10000) / 100);
        if (page === 1) params.delete("page"); else params.set("page", String(page));
        if (zoom === "width") params.delete("zoom"); else params.set("zoom", zoom);
        if (!viewer.pagesRotation) params.delete("rotate"); else params.set("rotate", String(viewer.pagesRotation));
        for (const [key, value] of [
          ["sidebar", sidebars[app.viewsManager.visibleView]], ["scroll", scrollModes[viewer.scrollMode]],
          ["spread", spreads[viewer.spreadMode]], ["properties", app.pdfDocumentProperties.dialog.open && "1"],
        ] as const) {
          if (value) params.set(key, value); else params.delete(key);
        }
        const find = app.findBar;
        if (find.opened) params.set("find", find.findField.value); else params.delete("find");
        for (const flag of findFlags) {
          if (find.opened && find[flag].checked) params.set(flag,"1"); else params.delete(flag);
        }
        const selected = app.findController.selected;
        if (!find.opened || searchInput || params.get("page") !== readRoute().params.get("page")) params.delete("hit");
        if (captureHit) {
          if (find.opened && selected.pageIdx + 1 === page && selected.matchIdx > 0) params.set("hit", String(selected.matchIdx + 1));
          else params.delete("hit");
        }
        previous = routeHash("edit", params);
        const replace = searchInput && editingSearch === owner;
        if (previous !== owner) {
          editingSearch = searchInput ? previous : "";
          writeRoute("edit", params, replace ? "replace" : "push");
        }
        searchInput = false;
      });
    };
    const ready = async (event: Event) => {
      const child: ViewerWindow | undefined = (event as CustomEvent).detail?.source;
      if (!child || child !== frame.contentWindow || !frame.contentDocument || child.document !== frame.contentDocument || child.location.href !== "about:srcdoc") return;
      app = child.PDFViewerApplication;
      const assets = "/assets/pdfjs-" + version;
      // Resolve annotation icons beside the pinned viewer, not at /images/
      // relative to the dashboard that owns the srcdoc document.
      const style = child.document.querySelector<HTMLLinkElement>('link[href$="/viewer.css"]')!;
      child.PDFViewerApplicationOptions.setAll({
        imageResourcesPath: new URL("images/", style.href).href,
        defaultUrl:"", disableHistory:true, disablePreferences:true, enableScripting:false, viewOnLoad:1,
        sidebarViewOnLoad:0, scrollModeOnLoad:0, spreadModeOnLoad:0, enableMerge:false, enableSplitMerge:false,
        enableAltTextModelDownload:false,
        externalLinkTarget:2, workerSrc:new URL(workerUrl, location.href).href,
        cMapUrl:assets+"/cmaps/", standardFontDataUrl:assets+"/standard_fonts/", wasmUrl:assets+"/wasm/", iccUrl:assets+"/iccs/",
      });
      // Printing stays available from the viewer toolbar. A document OpenAction
      // must not open the system print dialog as a side effect of a shared URL.
      app._initializeAutoPrint = () => {};
      try {
        await app.initializedPromise;
        if (signal.aborted) return;
        clearTimeout(bootTimeout);
        const doc = child.document;
        for (const type of ["pointerdown","wheel","touchstart","keydown","input","change"]) {
          doc.addEventListener(type, event => {
            if (!active()) return;
            userInput = true;
            if (type === "input") searchInput = event.target === app?.findBar.findField;
            else if (type === "pointerdown" || type === "keydown" && event.target !== app?.findBar.findField) editingSearch = "";
          }, {capture:true, passive:true, signal});
        }
        app.eventBus.on("find", event => {
          if (!userInput || !active()) return;
          pendingHit = undefined;
          captureHit = event.type === "again";
        });
        for (const event of ["navigationfindpage", "updatefindcontrolstate", "updatefindmatchescount"]) {
          app.eventBus.on(event, () => {
            if (pendingHit) queueMicrotask(restoreHit);
            else if (captureHit) publish();
          });
        }
        for (const event of ["pagechanging","scalechanging","rotationchanging","sidebarviewchanged","scrollmodechanged","spreadmodechanged","find","findbarclose"]) app.eventBus.on(event, publish);
        for (const [panel, key] of [["outline","outlineCount"], ["attachments","attachmentsCount"], ["layers","layersCount"]]) {
          app.eventBus.on(panel + "loaded", event => {
            if (signal.aborted || !app) return;
            if (event[key] === 0) emptySidebars.add(panel); else emptySidebars.delete(panel);
            if (!initialized) return;
            onStatus({pages:app.pagesCount, emptySidebars:[...emptySidebars]});
            if (current.current.params.get("sidebar") === panel && !emptySidebars.has(panel) &&
                app.viewsManager.visibleView !== sidebars.indexOf(panel)) {
              previous = ""; apply();
            }
          });
        }
        app.eventBus.on("documentinit", () => {
          if (signal.aborted || !app) return;
          initialized = true; onStatus({pages:app.pagesCount, emptySidebars:[...emptySidebars]}); apply();
        });
        const toolbarObserver = new MutationObserver(publish);
        toolbarObserver.observe(app.findBar.bar, {attributes:true, attributeFilter:["class"]});
        toolbarObserver.observe(app.pdfDocumentProperties.dialog, {attributes:true, attributeFilter:["open"]});
        signal.addEventListener("abort", () => toolbarObserver.disconnect(), {once:true});
        const password = doc.getElementById("passwordDialog");
        const observer = new MutationObserver(() => {
          if (!signal.aborted && password?.hasAttribute("open")) onStatus({password:true});
        });
        if (password) observer.observe(password, {attributes:true, attributeFilter:["open"]});
        signal.addEventListener("abort", () => observer.disconnect(), {once:true});
        const bytes = await source.arrayBuffer();
        if (!signal.aborted) await app.open({data:new Uint8Array(bytes), filename:name});
      } catch {
        if (!signal.aborted) onStatus({error:"Original PDF unavailable"});
      }
    };
    document.addEventListener("webviewerloaded", ready, {signal});
    return () => { controller.abort(); clearTimeout(bootTimeout); cancelAnimationFrame(scheduled); restore.current = () => {}; };
  }, [source, name, onStatus]);
  useLayoutEffect(() => { restore.current(); }, [view.visible, view.page, view.zoom, view.rotation, view.params]);
  return <iframe ref={iframe} data-cyberdeck-pdf-viewer title={name} srcDoc={viewerMarkup}
    className="min-h-0 w-full flex-1 border-0" />;
}
