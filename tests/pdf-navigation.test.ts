import { afterAll, beforeAll, beforeEach, expect, test as bunTest } from "bun:test";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { navigationPdf } from "./fixtures/navigation-pdf";

const test = (name: string, fn: () => Promise<void>) => bunTest(name, fn, 30000);
const ui = process.env.CYBERDECK_TEST_UI || join(import.meta.dir, "../dist/ui");
const requests: { node: string; path: string; authorization: string | null; query: string }[] = [];
const mutations: string[] = [], errors: string[] = [];
let locked = false, retrySucceeds = false;
const delayed = new Map<string, () => void>();
const overview = { fleetDir: "/fixture", status: { host: "Test", hosts: [], repo: {}, handoffOpen: 0, sessionsIndexed: 0 }, projects: [], todo: { sections: [] }, handoff: [], collab: { tasks: [], runs: [], auto: false }, services: { rows: [] } };
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 30, async fetch(req) {
  const url = new URL(req.url), original = url.pathname;
  if (original.startsWith("/api/")) {
    if (req.method !== "GET") { mutations.push(`${req.method} ${original}`); return Response.json({ error: "Writes forbidden" }, { status: 405 }); }
    const node = original.match(/^\/api\/nodes\/([^/]+)\/proxy\//)?.[1] || "";
    const path = original.replace(/^\/api\/nodes\/[^/]+\/proxy\//, "/api/");
    if (path === "/api/auth/whoami") return Response.json({ method: "none" });
    if (path === "/api/fleet/nodes") return Response.json({ self: { nodeId: "self", name: "Test", urls: [] }, nodes: [{ id: "peer-a", name: "Peer A", online: true }, { id: "peer-b", name: "Peer B", online: true }] });
    if (path === "/api/fs/stat") {
      if (node === "unknown") return Response.json({ error: "unknown node" }, { status: 404 });
      if (url.searchParams.get("path") === "/missing-metadata.pdf") return Response.json({ error: "not found" }, { status: 404 });
      return Response.json({ type: url.searchParams.get("path") === "/directory.pdf" ? "dir" : "file" });
    }
    if (path === "/api/fs/read") {
      const file = url.searchParams.get("path") || "";
      requests.push({ node, path: file, authorization: req.headers.get("authorization"), query: url.search });
      if (file === "/private.pdf" && req.headers.get("authorization") !== "Bearer fixture-token") return Response.json({ error: "Locked" }, {status:401});
      if (file.includes("slow")) await new Promise<void>(resolve => delayed.set(`${node}:${file}`, resolve));
      const status = file.includes("missing") ? 404 : file.includes("denied") ? 403 : file.includes("locked") ? 401 : file.includes("offline") || file.includes("retry") && !retrySucceeds ? 503 : 200;
      if (status !== 200) return Response.json({ error: "Fixture read failed" }, { status });
      return new Response(file.includes("password") ? Bun.file(join(import.meta.dir, "fixtures/navigation-password.pdf")) : file.includes("invalid") ? "not a pdf" : navigationPdf(), { headers: { "content-type": "application/pdf", "cache-control": "no-store" } });
    }
    if (locked) return Response.json({ error: "Locked" }, { status: 401 });
    if (path === "/api/control/overview") return Response.json(overview);
    if (path === "/api/status") return Response.json({ nodeName: "Test", version: "fixture", roots: [], repos: 0 });
    if (path === "/api/sessions") return Response.json({ sessions: [] });
    if (path === "/api/cmux/tree") return Response.json({ available: false, tree: [] });
    if (path === "/api/fs/text") return Response.json({ content: "Original text", size: 13 });
    if (path === "/api/applications") return Response.json({ applications: [] });
    return Response.json({ error: "Fixture endpoint unavailable" }, { status: 404 });
  }
  const installedAssets = process.env.CYBERDECK_PDF_ASSET_ORIGIN;
  if (installedAssets) return fetch(new URL(original, installedAssets));
  const file = Bun.file(join(ui, original === "/" ? "index.html" : original));
  return await file.exists() ? new Response(file) : new Response("Not found", { status: 404 });
} });
let browser: Browser, page: Page;
const route = (path = "/guide.pdf", other: Record<string, string> = {}) => `#/edit?${new URLSearchParams({ path, ...other })}`;
const go = (path?: string, other?: Record<string, string>) => page.goto(`${server.url}${route(path, other)}`);
const rendered = (n: number, target = page) => target.locator(`[data-testid=pdf-page][data-page="${n}"]`).waitFor({ state: "visible" });
const title = (value: string) => page.waitForFunction(value => document.title === value, value);
const param = (key: string) => page.evaluate(key => new URLSearchParams(location.hash.split("?")[1]).get(key), key);
const visit = async (hash: string) => { await page.evaluate(hash => { location.hash = hash; }, hash); };
async function held(key: string) {
  const until = Date.now() + 12000;
  while (!delayed.has(key)) {
    if (Date.now() > until) throw new Error(`Fixture did not receive held read: ${key}`);
    await Bun.sleep(10);
  }
}
const channel = process.env.CYBERDECK_PDF_BROWSER_CHANNEL;
beforeAll(async () => {
  browser = channel === "firefox" ? await firefox.launch({ firefoxUserPrefs: { "pdfjs.disabled": false } })
    : channel === "webkit" ? await webkit.launch()
    : await chromium.launch(channel ? { channel } : {});
});
beforeEach(async () => {
  for (const release of delayed.values()) release(); delayed.clear();
  await page?.context().close();
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  if (channel === "firefox") await context.route("**/*", route => {
    const dest = new URL(route.request().url());
    return dest.origin === server.url.origin ? route.continue() : route.abort();
  });
  await context.addInitScript(() => localStorage.setItem("cyberdeck-token", "fixture-token"));
  page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on("pageerror", e => errors.push(e.message));
  requests.length = 0; errors.length = 0; mutations.length = 0; locked = false; retrySucceeds = false;
});
afterAll(async () => { for (const release of delayed.values()) release(); await browser?.close(); server.stop(true); });

test("PDF direct links render real pages and restore page, zoom, rotation and node on reload/new tab", async () => {
  await go("/guide.pdf", { node: "peer-a", page: "2", zoom: "100", rotate: "90" }); await rendered(2);
  await title("guide.pdf · Page 2 of 3 · PDF · Peer A · Cyberdeck");
  expect(await page.getByLabel("PDF zoom").inputValue()).toBe("100");
  expect(await page.getByTestId("pdf-page").textContent()).toContain("Navigation fixture page 2");
  const canvas = await page.locator("[data-testid=pdf-page] canvas").evaluate((canvas: HTMLCanvasElement) => ({ width: canvas.width, height: canvas.height, ink: canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 !== 3 && value < 100) }));
  expect(canvas.width).toBeGreaterThan(canvas.height); expect(canvas.ink).toBe(true);
  if (process.env.CYBERDECK_TEST_ARTIFACTS) {
    mkdirSync(process.env.CYBERDECK_TEST_ARTIFACTS, { recursive: true });
    await page.screenshot({ path: join(process.env.CYBERDECK_TEST_ARTIFACTS, "pdf-rotated.png") });
  }
  const url = page.url(); await page.reload(); await rendered(2);
  const tab = await page.context().newPage(); await tab.goto(url); await rendered(2, tab); expect(await tab.title()).toContain("Peer A"); await tab.close();
  expect(requests.every(req => req.node === "peer-a" && req.authorization === "Bearer fixture-token" && !req.query.includes("token"))).toBe(true);
  expect(mutations).toEqual([]); expect(errors).toEqual([]);
});

test("PDF controls create one history entry; no-op, Back/Forward and page renders never fetch again", async () => {
  await go(); await rendered(1); const start = await page.evaluate(() => history.length);
  await page.getByRole("button", { name: "Next page", exact: true }).click(); await rendered(2);
  expect(await page.evaluate(() => history.length)).toBe(start + 1);
  await page.getByRole("button", { name: "Go", exact: true }).click(); expect(await page.evaluate(() => history.length)).toBe(start + 1);
  await page.getByLabel("PDF zoom").selectOption("150"); await rendered(2);
  await page.getByRole("button", { name: "Rotate clockwise" }).click(); await rendered(2);
  expect(await page.evaluate(() => history.length)).toBe(start + 3);
  await page.goBack(); await rendered(2); expect(await param("rotate")).toBe(null);
  await page.goBack(); await rendered(2); expect(await param("zoom")).toBe(null);
  await page.goBack(); await rendered(1); await title("guide.pdf · Page 1 of 3 · PDF · Cyberdeck");
  await page.goForward(); await rendered(2); expect(requests.filter(r => r.path === "/guide.pdf")).toHaveLength(1);
  if (process.env.CYBERDECK_TEST_ARTIFACTS) await page.screenshot({ path: join(process.env.CYBERDECK_TEST_ARTIFACTS, "pdf-fit-width.png") });
  expect(await page.locator("iframe").count()).toBe(0); expect(errors).toEqual([]);
});

test("PDF canonical defaults replace invalid parameters without extra history", async () => {
  await go("/guide.pdf", { page: "0001", zoom: "width", rotate: "0" }); await rendered(1);
  expect(await param("page")).toBe(null); expect(await param("zoom")).toBe(null); expect(await param("rotate")).toBe(null);
  const length = await page.evaluate(() => history.length);
  await visit(route("/guide.pdf", { page: "-2", zoom: "9999", rotate: "12" })); await rendered(1);
  await page.waitForFunction(() => !new URLSearchParams(location.hash.split("?")[1]).has("page"));
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await visit(route("/guide.pdf", { page: "0002", zoom: "0100", rotate: "0090" })); await rendered(2);
  expect(await param("page")).toBe("2"); expect(await param("zoom")).toBe("100"); expect(await param("rotate")).toBe("90");
});

test("PDF out-of-range pages preserve requested URLs and recover through history", async () => {
  await go("/guide.pdf", { page: "999" }); await page.getByTestId("pdf-error").waitFor();
  await title("guide.pdf · PDF page not found · Cyberdeck"); expect(await param("page")).toBe("999");
  await page.reload(); await title("guide.pdf · PDF page not found · Cyberdeck");
  await page.getByRole("button", { name: "First page", exact: true }).click(); await rendered(1);
  await page.goBack(); await title("guide.pdf · PDF page not found · Cyberdeck");
  await page.goForward(); await rendered(1); expect(errors).toEqual([]);
});

for (const [path, message] of [["/missing.pdf", "PDF not found"], ["/denied.pdf", "PDF access denied"], ["/offline.pdf", "PDF unavailable"], ["/invalid.pdf", "Invalid PDF"]]) {
  test(`${message} retains its selected file/node and never leaves a blank iframe`, async () => {
    await go(path, { node: "peer-a", page: "2" }); await page.getByTestId("pdf-error").waitFor();
    await title(`${path.slice(1)} · ${message} · Peer A · Cyberdeck`);
    expect(await param("path")).toBe(path); expect(await param("node")).toBe("peer-a");
    await page.reload(); await page.getByTestId("pdf-error").waitFor();
    await page.getByTestId("nav-services").click(); await title("Services · Cyberdeck");
    expect(errors).toEqual([]); expect(mutations).toEqual([]);
  });
}

test("PDF retry recovers the same selected page without adding history", async () => {
  await go("/retry.pdf", { page: "2" }); await page.getByTestId("pdf-error").waitFor();
  const url = page.url(), length = await page.evaluate(() => history.length); retrySucceeds = true;
  await page.getByRole("button", { name: "Retry preview" }).click(); await rendered(2);
  await title("retry.pdf · Page 2 of 3 · PDF · Cyberdeck");
  expect(page.url()).toBe(url); expect(await page.evaluate(() => history.length)).toBe(length);
});

test("retained PDFs and unsaved editors survive primary views and node changes with distinct owners", async () => {
  await page.goto(`${server.url}#/edit?path=%2Fdraft.txt`); await page.locator(".cm-content").fill("Unsaved draft");
  await visit(route("/guide.pdf", { page: "2", node: "peer-a" })); await rendered(2);
  await page.getByTestId("nav-services").click(); await title("Services · Cyberdeck");
  await visit(route("/guide.pdf", { page: "3", node: "peer-b" })); await rendered(3);
  await title("guide.pdf · Page 3 of 3 · PDF · Peer B · Cyberdeck");
  await page.goBack(); await title("Services · Cyberdeck"); await page.goBack(); await rendered(2);
  await title("guide.pdf · Page 2 of 3 · PDF · Peer A · Cyberdeck");
  expect(requests.filter(r => r.path === "/guide.pdf")).toHaveLength(2);
  await page.goBack(); expect(await page.locator(".cm-content").textContent()).toBe("Unsaved draft"); expect(errors).toEqual([]);
});

test("late PDF loads/errors cannot rename another route or steal a newer page selection", async () => {
  await go("/slow.pdf", { page: "2" }); await held(":/slow.pdf");
  await visit(route("/slow.pdf", { page: "3" })); delayed.get(":/slow.pdf")?.();
  await rendered(3); await title("slow.pdf · Page 3 of 3 · PDF · Cyberdeck");
  await visit(route("/slow-missing.pdf", { node: "peer-a", page: "2" }));
  await held("peer-a:/slow-missing.pdf");
  await page.getByTestId("nav-services").click(); delayed.get("peer-a:/slow-missing.pdf")?.();
  await page.waitForFunction(() => document.querySelector('[data-testid="pdf-error"]')?.textContent?.includes("no longer available"));
  await title("Services · Cyberdeck");
  await page.goBack(); await title("slow-missing.pdf · PDF not found · Peer A · Cyberdeck"); expect(errors).toEqual([]);
});

test("rapid PDF page/zoom/history transitions settle on the requested page with no render races", async () => {
  await go(); await rendered(1);
  await page.evaluate(() => {
    const next = document.querySelectorAll("[data-testid=pdf-preview] button")[2] as HTMLButtonElement;
    next.click(); next.click();
  });
  await rendered(3); expect(await param("page")).toBe("3");
  await page.goBack(); await page.goBack(); await page.goForward(); await rendered(2);
  await page.getByLabel("PDF zoom").selectOption("fit"); await rendered(2);
  await page.setViewportSize({ width: 800, height: 750 }); await rendered(2);
  expect(errors).toEqual([]); expect(requests).toHaveLength(1);
});

test("PDF local authentication failure locks, retains its route and disposes retained document owners", async () => {
  await go(); await rendered(1);
  await visit(route("/locked.pdf"));
  await title("Locked · Cyberdeck"); expect(await param("path")).toBe("/locked.pdf");
  expect(await page.getByTestId("pdf-preview").count()).toBe(0); expect(errors).toEqual([]);
});

test("a peer's denied PDF and a hidden local denial cannot lock the active serving view", async () => {
  await go("/locked.pdf", { node: "peer-a" }); await title("locked.pdf · PDF access denied · Peer A · Cyberdeck");
  await visit(route("/slow-locked.pdf"));
  await held(":/slow-locked.pdf");
  await page.getByTestId("nav-services").click(); delayed.get(":/slow-locked.pdf")?.();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="pdf-error"]')].some(el => el.textContent?.includes("denied")));
  await title("Services · Cyberdeck"); await page.goBack(); await title("Locked · Cyberdeck");
});

test("PDF metadata errors and directories have honest titles before reading file contents", async () => {
  await go("/missing-metadata.pdf"); await title("missing-metadata.pdf · PDF not found · Cyberdeck");
  await visit(route("/directory.pdf")); await title("directory.pdf · PDF unavailable · Cyberdeck");
  expect(await page.getByTestId("pdf-error").filter({ visible: true }).textContent()).toContain("directory");
  expect(requests).toHaveLength(0);
});

test("PDF links to an unknown machine retain their destination and distinguish it from a missing file", async () => {
  await go("/guide.pdf", { node: "unknown", page: "2" });
  await title("guide.pdf · Machine not found · PDF · unknown · Cyberdeck");
  expect(await param("node")).toBe("unknown"); expect(requests).toHaveLength(0);
  await page.reload(); await title("guide.pdf · Machine not found · PDF · unknown · Cyberdeck");
});

test("password-protected PDFs retain the requested page, keep passwords out of URLs and relock on refresh", async () => {
  await go("/password.pdf", { page: "2" }); await title("password.pdf · PDF password required · Cyberdeck");
  const url = page.url(), length = await page.evaluate(() => history.length);
  await page.getByLabel("PDF password", { exact: true }).fill("wrong"); await page.getByRole("button", { name: "Unlock PDF" }).click();
  await page.getByText("Incorrect password. Try again:").waitFor();
  await page.getByLabel("PDF password", { exact: true }).fill("fixture-password"); await page.getByRole("button", { name: "Unlock PDF" }).click();
  await rendered(2); await title("password.pdf · Page 2 of 3 · PDF · Cyberdeck");
  expect(page.url()).toBe(url); expect(await page.evaluate(() => history.length)).toBe(length);
  await page.getByTestId("nav-services").click(); await page.goBack(); await rendered(2);
  await page.reload(); await title("password.pdf · PDF password required · Cyberdeck");
  expect(await page.getByLabel("PDF password", { exact: true }).inputValue()).toBe(""); expect(errors).toEqual([]);
});

test("PDF original opens a shareable node/path link and retains an authenticated browser-viewer handoff", async () => {
  await go("/guide.pdf", { node: "peer-a", page: "2", zoom: "125", rotate: "90" });
  await rendered(2);
  const link = page.getByRole("link", { name: "Open original" });
  const destination = new URL((await link.getAttribute("href"))!, page.url());
  expect(destination.pathname).toBe("/");
  expect(destination.search).toBe("");
  const query = new URLSearchParams(destination.hash.split("?")[1]);
  expect(Object.fromEntries(query)).toEqual({ node: "peer-a", original: "1", page: "2", path: "/guide.pdf", rotate:"90", zoom: "125" });
  const length = await page.evaluate(() => history.length);
  const opened = page.context().waitForEvent("page");
  await link.click();
  const original = await opened;
  const object = original.getByRole("link",{name:"Open in browser viewer"});
  await object.waitFor({ state: "attached" });
  const title = "guide.pdf · Page 2 of 3 · Original PDF · Peer A · Cyberdeck";
  await original.waitForFunction(title => document.title === title, title);
  expect(original.url()).toBe(destination.href);
  const src = (await object.getAttribute("href"))!;
  expect(src.startsWith("blob:")).toBe(true);
  expect(new URLSearchParams(src.split("#")[1]).get("page")).toBe("2");
  expect(new URLSearchParams(src.split("#")[1]).get("zoom")).toBe("125");
  const contents = await original.evaluate(async address => {
    const res = await fetch(address);
    return [res.headers.get("content-type"), (await res.text()).startsWith("%PDF-")];
  }, src);
  expect(contents).toEqual(["application/pdf", true]);
  expect(await original.evaluate(() => !!opener)).toBe(false);
  await original.reload(); await object.waitFor({ state: "attached" });
  expect((await object.getAttribute("href"))!.split("#")[0]).not.toBe(src.split("#")[0]);
  expect(original.url()).toBe(destination.href);
  const fresh = await page.context().newPage(); await fresh.goto(destination.href);
  await fresh.waitForFunction(title => document.title === title, title);
  await fresh.close(); await original.close();
  expect(await page.evaluate(() => history.length)).toBe(length);
  expect(await param("rotate")).toBe("90");
  expect(requests.every(r => r.node === "peer-a" && r.authorization === "Bearer fixture-token" && !r.query.includes("token"))).toBe(true);
  expect(mutations).toEqual([]); expect(errors).toEqual([]);
});

test("PDF original preserves its full-document viewer through Back/Forward, with separate preview state", async () => {
  await go("/guide.pdf", { original: "1", page: "02", zoom: "fit", rotate: "90", unrelated: "remove" });
  const native = page.getByTestId("pdf-original").locator("iframe");
  await native.waitFor({ state: "attached" }); await title("guide.pdf · Page 2 of 3 · Original PDF · Cyberdeck");
  expect(await param("page")).toBe("2"); expect(await param("rotate")).toBe("90"); expect(await param("unrelated")).toBe(null);
  const selected = page.url(), src = await native.getAttribute("src");
  const length = await page.evaluate(() => history.length);
  await native.evaluate(el => el.setAttribute("data-same-document", "yes"));
  await page.getByRole("link", { name: "Return to preview" }).click();
  await rendered(2); await title("guide.pdf · Page 2 of 3 · PDF · Cyberdeck");
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.goBack(); await title("guide.pdf · Page 2 of 3 · Original PDF · Cyberdeck");
  expect(page.url()).toBe(selected);
  expect(await native.getAttribute("src")).toBe(src);
  expect(await native.getAttribute("data-same-document")).toBe("yes");
  await page.goForward(); await rendered(2);
  expect(requests.filter(r => r.path === "/guide.pdf")).toHaveLength(2);
  expect(errors).toEqual([]); expect(mutations).toEqual([]);
});

for (const [file, expected] of [["missing-metadata", "PDF not found"], ["denied", "PDF access denied"], ["invalid", "Invalid PDF"]]) {
  test(`PDF original shows a recoverable ${expected} state at the selected node on direct open and reload`, async () => {
    await go("/"+file+".pdf", {node:"peer-a",original:"1"});
    const expectedTitle=file+".pdf · "+expected+" · Peer A · Cyberdeck";
    await title(expectedTitle); const url=page.url();
    await page.reload(); await title(expectedTitle);
    expect(await page.getByTestId("pdf-original").getByRole("alert").textContent()).toContain(expected);
    expect(await page.locator("iframe[data-cyberdeck-pdf-viewer]").count()).toBe(0);
    await page.getByTestId("nav-services").click();await title("Services · Cyberdeck");
    await page.goBack();await title(expectedTitle);expect(page.url()).toBe(url);
    expect(errors).toEqual([]);expect(mutations).toEqual([]);
  });
}
test("PDF original retries in place and late local authorization only locks the selected original", async () => {
  await go("/retry.pdf",{original:"1"});await title("retry.pdf · PDF unavailable · Cyberdeck");
  const url=page.url(), length=await page.evaluate(()=>history.length);retrySucceeds=true;
  await page.getByRole("button",{name:"Retry original"}).click();await title("retry.pdf · Page 1 of 3 · Original PDF · Cyberdeck");
  expect(page.url()).toBe(url);expect(await page.evaluate(()=>history.length)).toBe(length);
  await visit(route("/slow-locked.pdf", {original:"1"}));await held(":/slow-locked.pdf");
  await page.getByTestId("nav-services").click();delayed.get(":/slow-locked.pdf")?.();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=pdf-original] [role=alert]')].some(e=>e.textContent?.includes("denied")));
  await title("Services · Cyberdeck");await page.goBack();await title("Locked · Cyberdeck");
  expect(await param("original")).toBe("1");expect(await page.locator("iframe[data-cyberdeck-pdf-viewer]").count()).toBe(0);
  expect(mutations).toEqual([]);expect(errors).toEqual([]);
});

test("PDF original shared links stop at authentication in a fresh signed-out browser context", async () => {
  await go("/private.pdf", {page:"2"}); await rendered(2);
  const href = new URL((await page.getByRole("link",{name:"Open original"}).getAttribute("href"))!,page.url()).href;
  const fresh = await browser.newContext();
  try {
    const tab = await fresh.newPage(); await tab.goto(href);
    await tab.waitForFunction(() => document.title === "Locked · Cyberdeck");
    expect(tab.url()).toBe(href); expect(await tab.locator("iframe[data-cyberdeck-pdf-viewer]").count()).toBe(0);
    expect(requests.at(-1)?.query).not.toContain("token");
    expect(requests.at(-1)?.authorization?.trim()).toBe("Bearer");
  } finally { await fresh.close(); }
});

test("PDF original toolbar shares page and zoom, restores form ownership and saves annotations", async () => {
  await go("/guide.pdf", {node:"peer-a",original:"1",page:"2",zoom:"125"});
  const frame = page.frameLocator("iframe[data-cyberdeck-pdf-viewer]");
  const input = frame.locator('input[name="Fixture field"]');
  await input.fill("Keep my unsaved form");
  const shared = page.url(), count = await page.evaluate(() => history.length);
  const number = frame.locator("#pageNumber");
  await number.click(); await number.fill("3"); await number.press("Enter");
  await title("guide.pdf · Page 3 of 3 · Original PDF · Peer A · Cyberdeck");
  expect(await param("page")).toBe("3");
  await frame.locator("#scaleSelect").selectOption("1.5");
  await page.waitForFunction(()=>location.hash.includes("zoom=150"));
  const changed=page.url();
  expect(await page.evaluate(()=>history.length)).toBe(count+2);
  await page.goBack(); await page.waitForFunction(()=>location.hash.includes("zoom=125"));
  expect(await number.inputValue()).toBe("3");
  await page.goBack(); await title("guide.pdf · Page 2 of 3 · Original PDF · Peer A · Cyberdeck");
  expect(page.url()).toBe(shared);expect(await input.inputValue()).toBe("Keep my unsaved form");
  const saved=await frame.locator("body").evaluate(async el=>{
    const pdf=(el.ownerDocument.defaultView as any).PDFViewerApplication.pdfDocument;
    const annots=await (await pdf.getPage(2)).getAnnotations();
    const bytes=await pdf.saveDocument();
    return {types:annots.map((a:any)=>a.subtype),containsForm:new TextDecoder("latin1").decode(bytes).includes("Keep my unsaved form")};
  });
  expect(saved.types.sort()).toEqual(["Text","Widget"]);expect(saved.containsForm).toBe(true);
  await page.goForward();await page.goForward();await page.waitForURL(changed);
  const fresh=await page.context().newPage();
  try {
    await fresh.goto(changed);await fresh.waitForFunction(()=>document.title.startsWith("guide.pdf · Page 3 of 3"));
    expect(await fresh.frameLocator("iframe[data-cyberdeck-pdf-viewer]").locator("#scaleSelect").inputValue()).toBe("1.5");
  } finally {await fresh.close();}
  await page.reload();await title("guide.pdf · Page 3 of 3 · Original PDF · Peer A · Cyberdeck");
  expect(await number.inputValue()).toBe("3");expect(await frame.locator("#scaleSelect").inputValue()).toBe("1.5");
  expect(mutations).toEqual([]);expect(errors).toEqual([]);
});

test("PDF original keeps out-of-range and password selections on the requested route", async () => {
  await go("/guide.pdf",{original:"1",page:"99",zoom:"150"});
  await title("guide.pdf · PDF page not found · Cyberdeck"); await page.getByText("Page 99 does not exist.",{exact:false}).waitFor();
  expect(await param("page")).toBe("99");await page.getByRole("button",{name:"First page"}).click();
  await title("guide.pdf · Page 1 of 3 · Original PDF · Cyberdeck");
  await page.goBack();await title("guide.pdf · PDF page not found · Cyberdeck");
  await go("/password.pdf",{original:"1",page:"2"});
  await title("password.pdf · PDF password required · Cyberdeck");
  const child=page.frameLocator('iframe[title="password.pdf"]');
  await child.locator("#password").fill("fixture-password");await child.locator("#passwordSubmit").click();
  await title("password.pdf · Page 2 of 3 · Original PDF · Cyberdeck");
  expect(page.url()).not.toContain("fixture-password");expect(mutations).toEqual([]);
});

test("PDF original works through gateways that deny framing HTTP documents", async () => {
  // The actual Probe dashboard permits same-origin reads and disallows
  // connect-src blob:. The reader can open the bytes it already authenticated.
  await page.addInitScript(() => {
    const fetcher = window.fetch;
    window.fetch = (...args) => {
      if (String(args[0]).startsWith("blob:")) throw new TypeError("Gateway disallows blob fetch");
      return fetcher(...args);
    };
  });
  let httpFrameRequests = 0;
  await page.route("**/*", async route => {
    if (route.request().resourceType() === "document" && route.request().frame().parentFrame()) {
      httpFrameRequests++;
      await route.fulfill({status:200,headers:{"X-Frame-Options":"DENY"},body:"Gateway"});
    } else await route.continue();
  });
  await go("/guide.pdf",{original:"1",page:"2"});
  await title("guide.pdf · Page 2 of 3 · Original PDF · Cyberdeck");
  expect(await page.frameLocator('iframe[title="guide.pdf"]').locator("#pageNumber").inputValue()).toBe("2");
  const note = page.frameLocator('iframe[title="guide.pdf"]').locator('img[src$="annotation-note.svg"]');
  await note.waitFor({ state: "attached" });
  await note.evaluate((image: HTMLImageElement) => image.decode());
  expect(await note.evaluate((image: HTMLImageElement) => new URL(image.src).origin)).toBe(server.url.origin);
  expect(httpFrameRequests).toBe(0);
});

test("PDF original remembers layout, sidebar and document properties across direct links and Back", async () => {
  await go("/guide.pdf", {original:"1", page:"2", sidebar:"pages", scroll:"page", spread:"odd", properties:"1"});
  const child = page.frameLocator('iframe[title="guide.pdf"]');
  const dialog = child.locator("#documentPropertiesDialog");
  await title("guide.pdf · Document properties · Page 1 of 3 · Original PDF · Cyberdeck");
  await dialog.waitFor({state:"visible"});
  expect(await child.locator("#fileNameField").textContent()).toBe("guide.pdf");
  const controls = async () => child.locator("body").evaluate(el => {
    const app = (el.ownerDocument.defaultView as any).PDFViewerApplication;
    return [app.viewsManager.visibleView, app.pdfViewer.scrollMode, app.pdfViewer.spreadMode];
  });
  expect(await controls()).toEqual([1,3,1]);
  expect(await param("page")).toBeNull();
  const start = await page.evaluate(() => history.length);
  await child.locator("#documentPropertiesClose").click();
  await title("guide.pdf · Page 1 of 3 · Original PDF · Cyberdeck");
  await child.locator("#viewsManagerToggleButton").click(); await page.waitForFunction(()=>!location.hash.includes("sidebar="));
  expect(await page.evaluate(()=>history.length)).toBe(start+2);
  await page.goBack(); await page.waitForFunction(()=>location.hash.includes("sidebar=pages"));
  await page.goBack(); await dialog.waitFor();
  await page.reload(); await dialog.waitFor(); expect(await controls()).toEqual([1,3,1]);
  expect(mutations).toEqual([]); expect(errors).toEqual([]);
});

test("PDF original Find edits coalesce, retain search options and restore on fresh open", async () => {
  await go("/guide.pdf", {original:"1"});
  const child = page.frameLocator('iframe[title="guide.pdf"]'), input = child.locator("#findInput");
  await title("guide.pdf · Page 1 of 3 · Original PDF · Cyberdeck");
  const start = await page.evaluate(()=>history.length);
  await child.locator("#viewFindButton").click(); await page.waitForFunction(()=>location.hash.includes("find="));
  await input.pressSequentially("Navigation", {delay:45});
  await page.waitForFunction(()=>location.hash.includes("find=Navigation"));
  expect(await page.evaluate(()=>history.length)).toBe(start+2);
  await child.locator('label[for="findMatchCase"]').click(); await page.waitForFunction(()=>location.hash.includes("caseSensitive=1"));
  const shared=page.url();
  await page.goBack(); await page.waitForFunction(()=>!location.hash.includes("caseSensitive="));
  await page.goBack(); await page.waitForFunction(()=>new URLSearchParams(location.hash.split("?")[1]).get("find")==="");
  expect(await input.inputValue()).toBe("");
  const fresh=await page.context().newPage();
  try {
    await fresh.goto(shared); const frame=fresh.frameLocator('iframe[title="guide.pdf"]');
    await frame.locator("#findInput").waitFor();
    expect(await frame.locator("#findInput").inputValue()).toBe("Navigation");
    expect(await frame.locator("#findMatchCase").isChecked()).toBe(true);
    expect(await fresh.title()).toContain("Find");
  } finally { await fresh.close(); }
  expect(mutations).toEqual([]); expect(errors).toEqual([]);
});

test("PDF original keeps a new annotation through history and exports it from the viewer toolbar", async () => {
  await go("/guide.pdf", {original:"1",page:"2",zoom:"100"});
  await title("guide.pdf · Page 2 of 3 · Original PDF · Cyberdeck");
  const child=page.frameLocator('iframe[title="guide.pdf"]');
  await child.locator("#editorFreeTextButton").click();
  const layer=child.locator('.page[data-page-number="2"] .annotationEditorLayer');
  await layer.click({position:{x:120,y:150}});
  const editor=layer.locator('[contenteditable="true"]').first();
  await editor.fill("Independent fixture annotation");
  await editor.press("Escape");
  const number=child.locator("#pageNumber");
  await number.fill("3"); await number.press("Enter");
  await title("guide.pdf · Page 3 of 3 · Original PDF · Cyberdeck");
  await page.goBack(); await title("guide.pdf · Page 2 of 3 · Original PDF · Cyberdeck");
  const download=page.waitForEvent("download");
  await child.locator("#downloadButton").click();
  const saved=await download;
  expect(saved.suggestedFilename()).toBe("guide.pdf");
  const bytes=new Uint8Array(await Bun.file((await saved.path())!).arrayBuffer());
  const annotation=await child.locator("body").evaluate(async (el,data) => {
    const pdf=(el.ownerDocument.defaultView as any).pdfjsLib;
    const load=pdf.getDocument({data:new Uint8Array(data)});
    const clone=await load.promise;
    try {
      return (await (await clone.getPage(2)).getAnnotations()).find((a:any)=>a.subtype==="FreeText")?.contentsObj?.str;
    } finally { await load.destroy(); }
  },Array.from(bytes));
  expect(annotation).toBe("Independent fixture annotation");
  expect(mutations).toEqual([]);expect(errors).toEqual([]);
});

test("PDF original keeps a missing outline link and returns to the selected page", async () => {
  await go("/guide.pdf",{original:"1",page:"2",sidebar:"outline"});
  await title("guide.pdf · PDF outline unavailable · Cyberdeck");
  expect(await param("sidebar")).toBe("outline");
  await page.reload(); await title("guide.pdf · PDF outline unavailable · Cyberdeck");
  await page.getByRole("button",{name:"Return to document"}).click();
  await title("guide.pdf · Page 2 of 3 · Original PDF · Cyberdeck");
  await page.goBack(); await title("guide.pdf · PDF outline unavailable · Cyberdeck");
  expect(errors).toEqual([]);expect(mutations).toEqual([]);
});

test("PDF original links the exact Find occurrence and keeps missing matches recoverable", async () => {
  await go("/guide.pdf",{original:"1",find:"Navigation",page:"2"});
  const child=page.frameLocator('iframe[title="guide.pdf"]');
  const selected=() => child.locator("body").evaluate(el=>(el.ownerDocument.defaultView as any).PDFViewerApplication.findController.selected);
  await child.locator(".highlight.selected").waitFor();
  expect(await selected()).toEqual({pageIdx:1,matchIdx:0});
  await child.locator("#findNextButton").click(); await page.waitForFunction(()=>location.hash.includes("hit=2"));
  const shared=page.url();
  await page.goBack(); await page.waitForFunction(()=>!location.hash.includes("hit="));
  expect(await selected()).toEqual({pageIdx:1,matchIdx:0});
  await page.goForward();await page.waitForURL(shared); expect(await selected()).toEqual({pageIdx:1,matchIdx:1});
  await page.reload();await child.locator(".highlight.selected").waitFor();
  await page.waitForFunction(()=>((document.querySelector("iframe[data-cyberdeck-pdf-viewer]") as HTMLIFrameElement)?.contentWindow as any)?.PDFViewerApplication?.findController?.selected.matchIdx===1);
  expect(await selected()).toEqual({pageIdx:1,matchIdx:1});
  await go("/guide.pdf",{original:"1",find:"Navigation",page:"2",hit:"99"});
  await title("guide.pdf · PDF match not found · Cyberdeck");
  await page.getByRole("button",{name:"Return to search"}).click();
  await title("guide.pdf · Find · Page 2 of 3 · Original PDF · Cyberdeck");
  expect(mutations).toEqual([]);expect(errors).toEqual([]);
});

// The default headless shell lacks Chromium's native PDF extension. Run with
// CYBERDECK_PDF_BROWSER_CHANNEL=chromium, firefox or webkit.
if (channel === "chromium" || channel === "firefox" || channel === "webkit") {
  test(channel === "webkit" ? "PDF detached WebKit plug-in receives the selection independently" :
    "PDF detached browser viewer restores the selection and owns its later navigation", async () => {
    await go("/private.pdf", {node:"peer-a", original:"1", page:"2", zoom:"125"});
    const expected = "private.pdf · Page 2 of 3 · Original PDF · Peer A · Cyberdeck";
    await title(expected);
    const selected = page.url(), length = await page.evaluate(() => history.length);
    const [tab] = await Promise.all([
      page.context().waitForEvent("page"),
      page.getByRole("link", {name:"Open in browser viewer"}).click(),
    ]);
    try {
      await tab.waitForURL(/^blob:.*#page=2&zoom=125$/);
      expect(await tab.evaluate(() => !!opener)).toBe(false);
      let checkViewer: () => Promise<void>;
      if (channel === "webkit") {
        // WebKit exposes its PDF plug-in, but not its native page controls.
        const plugin = tab.locator('embed[type="application/pdf"]');
        checkViewer = async () => {
          await plugin.waitFor({ state: "attached" });
          expect(await plugin.getAttribute("src")).toBe(tab.url());
          expect(await tab.evaluate(() => document.contentType)).toBe("application/pdf");
        };
      } else {
        const viewer = channel === "firefox" ? tab.mainFrame() :
          tab.frames().find(f => f.url().startsWith("chrome-extension://")) ||
          await tab.waitForEvent("framenavigated", {
            predicate: frame => frame.url().startsWith("chrome-extension://"), timeout:12000,
          });
        const number = viewer.locator(channel === "firefox" ? "#pageNumber" : "viewer-toolbar viewer-page-selector input");
        await viewer.waitForFunction(firefox => {
          if (firefox) return document.querySelector<HTMLInputElement>("#pageNumber")?.value === "2"
            && document.querySelector<HTMLSelectElement>("#scaleSelect")?.value === "1.25";
          const bar = document.querySelector("pdf-viewer")?.shadowRoot?.querySelector("viewer-toolbar")?.shadowRoot;
          return bar?.querySelector("viewer-page-selector")?.shadowRoot?.querySelector("input")?.value === "2"
            && bar.querySelector("input")?.value === "125%";
        }, channel === "firefox", {timeout:12000});
        await number.fill("3");
        await number.press("Enter");
        await number.blur();
        checkViewer = async () => { expect(await number.inputValue()).toBe("3"); };
      }
      await checkViewer();
      await page.getByTestId("nav-controls").click();
      await title("Controls · Cyberdeck");
      await checkViewer();
      await page.goBack();
      await title(expected);
      expect(page.url()).toBe(selected);
      expect(await page.evaluate(() => history.length)).toBe(length + 1);
      await checkViewer();
      expect(requests).toHaveLength(1);
      expect(requests[0].node).toBe("peer-a");
      expect(requests[0].authorization).toBe("Bearer fixture-token");
      expect(mutations).toEqual([]);
      expect(errors).toEqual([]);
    } finally { await tab.close(); }
  });
}
